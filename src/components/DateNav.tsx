import { useAppState } from "../state/AppStateContext";
import { addDays, formatLong, formatShort, isFuture, relativeLabel, todayKey } from "../lib/dates";
import { haptic } from "../lib/haptics";
import { Icon } from "./ui/Icon";

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The last day shown by the strip: today while the selected day is in the
 *  last week, otherwise the week that ends three days after the selection. */
export function weekStripEnd(selected: string, today: string): string {
  if (selected > addDays(today, -7)) return today;
  const end = addDays(selected, 3);
  return end > today ? today : end;
}

function StripArrow({ dir, disabled, onClick }: { dir: -1 | 1; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="mike-week-arrow"
      aria-label={dir < 0 ? "Previous week" : "Next week"}
      disabled={disabled}
      onClick={() => {
        haptic("selection");
        onClick();
      }}
    >
      <Icon name={dir < 0 ? "chevronLeft" : "chevronRight"} size={20} />
    </button>
  );
}

/** Today week strip (Bone Mono): seven days, each a weekday label over a date
 *  chip, with a clay dot under the days that have food logged. Tapping a day selects it; the arrows step a week. */
export function WeekStrip() {
  const { state, dispatch } = useAppState();
  const today = todayKey();
  const logged = new Set(state.diary.map((entry) => entry.date));
  const end = weekStripEnd(state.selectedDate, today);
  const days = Array.from({ length: 7 }, (_, index) => addDays(end, index - 6));
  const stepWeek = (dir: -1 | 1) => {
    const next = addDays(state.selectedDate, dir * 7);
    dispatch({ type: "setDate", date: next > today ? today : next });
  };
  return (
    <div className="mike-week">
      <StripArrow dir={-1} onClick={() => stepWeek(-1)} />
      <div className="mike-week-strip" role="group" aria-label="Week">
        {days.map((key) => {
          const [year, month, day] = key.split("-").map(Number);
          const weekday = new Date(year, month - 1, day).getDay();
          const isSelected = key === state.selectedDate;
          const hasLog = logged.has(key);
          const isFutureDay = key > today;
          return (
            <button
              key={key}
              type="button"
              className={`mike-week-day${isSelected ? " is-selected" : ""}${isFutureDay ? " is-future" : ""}`}
              data-date={key}
              aria-pressed={isSelected}
              disabled={isFutureDay}
              aria-label={`${formatLong(key)}, ${hasLog ? "food logged" : "no food logged"}`}
              onClick={() => {
                haptic("selection");
                dispatch({ type: "setDate", date: key });
              }}
            >
              <span className="mike-week-letter" aria-hidden="true">{WEEKDAY_SHORT[weekday]}</span>
              <span className="mike-week-chip" aria-hidden="true">{day}</span>
              <span className={`mike-week-dot${hasLog ? " is-logged" : ""}`} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <StripArrow dir={1} disabled={end === today} onClick={() => stepWeek(1)} />
    </div>
  );
}

/** Shared prev/next day navigation. */
export function DateNav({ compact = false }: { compact?: boolean }) {
  const { state, dispatch } = useAppState();
  const date = state.selectedDate;
  return (
    <div className="date-row">
      <button type="button" className="date-arrow" aria-label="Previous day" onClick={() => dispatch({ type: "setDate", date: addDays(date, -1) })}>
<Icon name="chevronLeft" size={20} />
      </button>
      <div className="date-button">
        <p className={`date-title${compact ? " date-title-compact" : ""}`}>
          {relativeLabel(date)} · {formatShort(date)}
        </p>
      </div>
      <button
        type="button"
        className="date-arrow"
        aria-label="Next day"
        disabled={isFuture(date)}
        onClick={() => dispatch({ type: "setDate", date: addDays(date, 1) })}
      >
<Icon name="chevronRight" size={20} />
      </button>
    </div>
  );
}
