import { useAppState } from "../state/AppStateContext";
import { addDays, formatLong, formatShort, isFuture, relativeLabel, todayKey } from "../lib/dates";
import { haptic } from "../lib/haptics";
import { ThemedIcon } from "./ui/ThemedIcon";

const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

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
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={dir < 0 ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
      </svg>
    </button>
  );
}

/** Today v3 week strip: seven days, each with a mini ring that fills when
 *  food was logged that day. Tapping a day selects it; the arrows step a week. */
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
          return (
            <button
              key={key}
              type="button"
              className={`mike-week-day${isSelected ? " is-selected" : ""}`}
              data-date={key}
              aria-pressed={isSelected}
              aria-label={`${formatLong(key)}, ${hasLog ? "food logged" : "no food logged"}`}
              onClick={() => {
                haptic("selection");
                dispatch({ type: "setDate", date: key });
              }}
            >
              <span className="mike-week-letter" aria-hidden="true">{WEEKDAY_LETTERS[weekday]}</span>
              <svg className="mike-week-ring" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
                <circle className="mike-week-ring-track" cx="14" cy="14" r="11" />
                <circle
                  className={`mike-week-ring-fill${hasLog ? " is-logged" : ""}`}
                  cx="14"
                  cy="14"
                  r="11"
                  pathLength={100}
                  strokeDasharray={hasLog ? "100 100" : "0 100"}
                />
              </svg>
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
        <ThemedIcon
          light="/design-assets/v4/e509f.svg"
          dark="/design-assets/v4/d7c92.svg"
          width={22}
          height={22}
          style={{ transform: "rotate(180deg)" }}
        />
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
        <ThemedIcon
          light="/design-assets/v4/eff3b.svg"
          dark="/design-assets/v4/1b921.svg"
          width={22}
          height={22}
        />
      </button>
    </div>
  );
}
