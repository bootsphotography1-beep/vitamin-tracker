import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useT } from "../i18n";
import {
  deleteManualWeightEntry,
  localCalendarKey,
  saveManualWeightEntry,
  weighInReadingInRange,
  weighInInstant,
  weighInMomentError,
  weighInTimeInput,
  type MergedWeightPoint,
} from "../lib/bodyMetrics";
import { haptic } from "../lib/haptics";
import { kgToLb, lbToKg, loadUnitSystem, type UnitSystem } from "./nutrition-setup/units";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { DateWheel, TimeWheel, clampTime, formatDateValue, formatTimeValue } from "./WeightLogPicker";
import "../styles/weight-log.css";

export interface WeightLogScreenProps {
  /** Ignored: the page always opens on today's local date and time, even from a
   *  historical Today view. A past day is only ever chosen in the Date row. */
  date?: string;
  series: readonly MergedWeightPoint[];
  /** Back chevron, Escape, or a finished save: return to Today. */
  onClose: () => void;
  /** Called after the stored log changed (a save or a delete). */
  onSaved: () => void;
}

function displayWeightNumber(kg: number, units: UnitSystem): number {
  const value = units === "imperial" ? kgToLb(kg) : kg;
  return Math.round(value * 10) / 10;
}

/** "Wed, Dec 2" for a YYYY-MM-DD key (the key itself if it can't be read). */
function formatWeighInDate(dateKey: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!parts) return dateKey;
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** "8:12 AM" for an `HH:mm` string, in the device's clock style. */
function formatClock(hhmm: string): string {
  const at = new Date(2000, 0, 1, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
  return at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function nowTimeInput(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/** The full "Log weight" page (phone). Weight stays in kg on disk; the profile's
 *  unit only controls what is shown and typed. Date and time are saved with the
 *  entry. Health weigh-ins are listed but read-only. */
export function WeightLogScreen({ series, onClose, onSaved }: WeightLogScreenProps) {
  const t = useT();
  const units = loadUnitSystem();
  const unitLabel = units === "imperial" ? "lb" : "kg";
  const titleId = useId();
  const inputId = useId();
  const dateRowId = useId();
  const timeRowId = useId();
  const datePanelId = useId();
  const timePanelId = useId();

  const [mountedAt] = useState(() => new Date());
  const today = localCalendarKey(mountedAt);
  const [valueText, setValueText] = useState(() => {
    const latest = series[0];
    return latest ? String(displayWeightNumber(latest.kg, units)) : "";
  });
  const [dateKey, setDateKey] = useState(today);
  // The time captured when the page opened: shown as "Now" until it is changed.
  const [defaultTime] = useState(() => nowTimeInput(mountedAt));
  const [timeText, setTimeText] = useState(defaultTime);
  const [openPicker, setOpenPicker] = useState<"date" | "time" | null>(null);
  const dateRowRef = useRef<HTMLButtonElement>(null);
  const timeRowRef = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const edited = useRef(false);

  // Empty field: the placeholder is the last logged weight in the shown unit
  // ("0.0" with no history), always one decimal.
  const placeholder = series[0] ? displayWeightNumber(series[0].kg, units).toFixed(1) : "0.0";
  // The box always fits the longer of what is typed and the placeholder, and a
  // long entry steps the size down instead of clipping (48 px stays whenever it fits).
  const fitChars = Math.max(valueText.length, placeholder.length, 3);
  const fit = fitChars <= 7 ? "full" : fitChars === 8 ? "medium" : "small";

  // Health can finish loading after the page opens: until the owner types,
  // the field follows the latest weight.
  const latestKg = series[0]?.kg;
  useEffect(() => {
    if (edited.current || latestKg == null) return;
    setValueText(String(displayWeightNumber(latestKg, units)));
  }, [latestKg, units]);

  // Escape closes an open wheel first (focus returns to its row), then the page.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // This page owns Escape for its open wheel, and otherwise asks its
      // PushedPage parent to pop (the parent keeps the DOM through the motion).
      event.preventDefault();
      event.stopPropagation();
      if (openPicker) {
        setOpenPicker(null);
        (openPicker === "date" ? dateRowRef : timeRowRef).current?.focus();
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, openPicker]);

  const togglePicker = (which: "date" | "time") => {
    setOpenPicker((current) => (current === which ? null : which));
    // Put the keyboard away: the wheel replaces it.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
  };

  // The page covers the whole screen: keep the Today page behind it out of the
  // tab order and away from assistive tech while it is open.
  useEffect(() => {
    const app = document.getElementById("root");
    if (!app) return;
    const hadInert = app.hasAttribute("inert");
    const hadHidden = app.getAttribute("aria-hidden");
    app.setAttribute("inert", "");
    app.setAttribute("aria-hidden", "true");
    return () => {
      if (!hadInert) app.removeAttribute("inert");
      if (hadHidden == null) app.removeAttribute("aria-hidden");
      else app.setAttribute("aria-hidden", hadHidden);
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const num = Number(valueText.trim());
    if (!Number.isFinite(num) || num <= 0) {
      setError(t("Enter a weight reading."));
      return;
    }
    // The bounds are checked in the unit the user typed, so they match the copy exactly:
    // 35 to 990 lb inclusive, or 15 to 450 kg inclusive. The value is stored in kg.
    const kg = units === "imperial" ? lbToKg(valueText) : num;
    if (!weighInReadingInRange(num, units) || kg == null || !Number.isFinite(kg)) {
      setError(units === "imperial" ? t("Enter a weight between 35 and 990 lb.") : t("Enter a weight between 15 and 450 kg."));
      return;
    }
    const now = new Date();
    const momentError = weighInMomentError(dateKey, timeText, now);
    if (momentError) {
      setError(momentError);
      return;
    }
    const at = weighInInstant(dateKey, timeText);
    if (!at || !saveManualWeightEntry(dateKey, kg, now, at)) {
      setError(t("Couldn't save this weight. Try again."));
      return;
    }
    haptic("success");
    onSaved();
    onClose();
  };

  return (
    <div className="weight-log-screen" data-testid="weight-log-screen" role="region" aria-labelledby={titleId}>
      <header className="weight-log-head">
        <button type="button" className="weight-log-back" aria-label={t("Back")} data-testid="weight-log-back" onClick={onClose}>
          <Icon name="chevronLeft" size={24} />
        </button>
        <h1 id={titleId} className="weight-log-title">{t("Log weight")}</h1>
      </header>

      {/* "weight-log-sheet" is the long-standing hook for the entry form. */}
      <form className="weight-log-form" onSubmit={submit} data-testid="weight-log-sheet" noValidate>
        <div className="weight-log-body">
          <label htmlFor={inputId} className="sr-only">{t("Weight ({unit})", { unit: unitLabel })}</label>
          <div className="weight-log-field">
            <input
              id={inputId}
              type="text"
              inputMode="decimal"
              className="weight-log-input"
              data-testid="weight-log-input"
              placeholder={placeholder}
              maxLength={10}
              data-fit={fit}
              style={{ width: `${fitChars + 0.5}ch` }}
              value={valueText}
              onChange={(e) => {
                edited.current = true;
                setValueText(e.target.value);
                setError(null);
              }}
              onFocus={(e) => e.currentTarget.select()}
              autoFocus
            />
            <span className="weight-log-unit">{unitLabel}</span>
          </div>
          {error ? <p className="field-error weight-log-error" role="alert">{error}</p> : null}

          <div className="weight-log-rows">
            <div className="weight-log-pick">
              <button
                ref={dateRowRef}
                id={dateRowId}
                type="button"
                className="weight-log-row"
                data-testid="weight-log-date"
                aria-expanded={openPicker === "date"}
                aria-controls={datePanelId}
                onClick={() => togglePicker("date")}
              >
                <span className="weight-log-row-label">{t("Date")}</span>
                <span className="weight-log-row-value" data-testid="weight-log-date-value">
                  {formatDateValue(dateKey)}
                </span>
              </button>
              {openPicker === "date" ? (
                <div id={datePanelId} className="weight-log-wheel-panel">
                  <DateWheel
                    dateKey={dateKey}
                    maxKey={localCalendarKey()}
                    onChange={(next) => {
                      setDateKey(next);
                      // Landing on today with a later time (picked on a past day): pull it back to now.
                      const nowAt = new Date();
                      if (next === localCalendarKey(nowAt)) setTimeText((prev) => clampTime(prev, nowTimeInput(nowAt)));
                      setError(null);
                    }}
                  />
                </div>
              ) : null}
            </div>
            <div className="weight-log-pick">
              <button
                ref={timeRowRef}
                id={timeRowId}
                type="button"
                className="weight-log-row"
                data-testid="weight-log-time"
                aria-expanded={openPicker === "time"}
                aria-controls={timePanelId}
                onClick={() => togglePicker("time")}
              >
                <span className="weight-log-row-label">{t("Time")}</span>
                <span className="weight-log-row-value" data-testid="weight-log-time-value">
                  {formatTimeValue(timeText, defaultTime)}
                </span>
              </button>
              {openPicker === "time" ? (
                <div id={timePanelId} className="weight-log-wheel-panel">
                  <TimeWheel
                    value={timeText}
                    // Today: nothing later than the current local time can be chosen.
                    maxTime={() => {
                      const nowAt = new Date();
                      return dateKey === localCalendarKey(nowAt) ? nowTimeInput(nowAt) : null;
                    }}
                    onChange={(next) => {
                      setTimeText(next);
                      setError(null);
                    }}
                  />
                </div>
              ) : null}
            </div>
          </div>

          {series.length > 0 ? (
            <section className="weight-log-history" aria-labelledby={`${titleId}-recent`}>
              <h2 id={`${titleId}-recent`} className="weight-log-history-title">{t("Recent weigh-ins")}</h2>
              <ul className="weight-log-history-list">
                {series.slice(0, 10).map((pt) => {
                  const clock = weighInTimeInput(pt);
                  return (
                    <li key={pt.id} className="weight-log-history-row" data-testid={`weight-history-row-${pt.date}`}>
                      <span className="weight-log-history-when">
                        <span className="weight-log-history-date">{formatWeighInDate(pt.date)}</span>
                        {clock ? <span className="weight-log-history-time">{formatClock(clock)}</span> : null}
                      </span>
                      <span className="weight-log-history-right">
                        <strong className="weight-log-history-val">
                          {displayWeightNumber(pt.kg, units)} {unitLabel}
                        </strong>
                        <span className="weight-log-source-tag">{pt.source === "health" ? t("Health") : t("You")}</span>
                        {pt.source === "manual" ? (
                          <button
                            type="button"
                            className="weight-log-del"
                            aria-label={t("Delete weigh-in on {date}", { date: formatWeighInDate(pt.date) })}
                            onClick={() => {
                              haptic("light");
                              deleteManualWeightEntry(pt.id);
                              onSaved();
                            }}
                          >
                            <Icon name="trash" size={16} />
                          </button>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : (
            <p className="weight-log-empty">{t("No weigh-ins logged yet.")}</p>
          )}
        </div>

        <div className="weight-log-footer">
          <Button type="submit" full hapticKind={false} className="weight-log-save" data-testid="weight-log-save">{t("Save weight")}</Button>
        </div>
      </form>
    </div>
  );
}
