import type { CSSProperties } from "react";
import { useAppState } from "../state/AppStateContext";
import { addDays, formatLong, formatShort, isFuture, relativeLabel, todayKey } from "../lib/dates";
import { haptic } from "../lib/haptics";
import { Icon } from "./ui/Icon";
import { useT, weekdayNames } from "../i18n";

/** The Monday to Sunday week that holds `key`. Calendar arithmetic on local day keys, so a daylight saving change cannot shift a day. */
export function weekDays(key: string): string[] {
  const [y, m, d] = key.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay(); // 0 = Sunday
  const monday = addDays(key, -((dow + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

function StripArrow({ dir, disabled, onClick }: { dir: -1 | 1; disabled?: boolean; onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="mike-week-arrow"
      aria-label={dir < 0 ? t("Previous week") : t("Next week")}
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
 *  chip. There is no marker under a day: whether food was logged is in each day's accessible name only.
 *  Tapping a day selects it; the arrows step a week. The selected index feeds
 *  the sliding highlight in the strip's single surface. */
export function WeekStrip() {
  const t = useT();
  const { state, dispatch } = useAppState();
  const weekdays = weekdayNames("short");
  const today = todayKey();
  const logged = new Set(state.diary.map((entry) => entry.date));
  // Monday to Sunday, not a rolling seven days: the days after today stay in the strip, dimmed and not selectable.
  const days = weekDays(state.selectedDate);
  const selectedIndex = Math.max(0, days.indexOf(state.selectedDate));
  const weekHasToday = days.includes(today) || days[0] > today;
  const stepWeek = (dir: -1 | 1) => {
    const next = addDays(state.selectedDate, dir * 7);
    dispatch({ type: "setDate", date: next > today ? today : next });
  };
  return (
    <div className="mike-week">
      <StripArrow dir={-1} onClick={() => stepWeek(-1)} />
      <div className="mike-week-strip" role="group" aria-label={t("Week")} style={{ "--week-index": selectedIndex } as CSSProperties}>
        <span className="mike-week-thumb" aria-hidden="true" />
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
              aria-label={hasLog ? t("{date}, food logged", { date: formatLong(key) }) : t("{date}, no food logged", { date: formatLong(key) })}
              onClick={() => {
                haptic("selection");
                dispatch({ type: "setDate", date: key });
              }}
            >
              <span className="mike-week-letter" aria-hidden="true">{weekdays[weekday]}</span>
              <span className="mike-week-chip" aria-hidden="true">{day}</span>
            </button>
          );
        })}
      </div>
      <StripArrow dir={1} disabled={weekHasToday} onClick={() => stepWeek(1)} />
    </div>
  );
}

/** Shared prev/next day navigation. */
export function DateNav({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const date = state.selectedDate;
  return (
    <div className="date-row">
      <button type="button" className="date-arrow" aria-label={t("Previous day")} onClick={() => dispatch({ type: "setDate", date: addDays(date, -1) })}>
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
        aria-label={t("Next day")}
        disabled={isFuture(date)}
        onClick={() => dispatch({ type: "setDate", date: addDays(date, 1) })}
      >
<Icon name="chevronRight" size={20} />
      </button>
    </div>
  );
}
