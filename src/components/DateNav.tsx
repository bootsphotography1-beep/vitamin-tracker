import { useRef, useState, type CSSProperties } from "react";
import { useAppState } from "../state/AppStateContext";
import { addDays, formatLong, formatShort, isFuture, relativeLabel, todayKey } from "../lib/dates";
import { haptic } from "../lib/haptics";
import { MOTION_S_CURVE } from "./motion/motionTokens";
import { useReducedMotion } from "./motion/useReducedMotion";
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
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; id: number; time: number; locked: boolean }>();
  const [preview, setPreview] = useState(false);
  const reduced = useReducedMotion();
  const settle = useRef<Animation>();
  const suppressClick = useRef(false);
  const finish = (x: number, id: number, cancelled = false) => {
    const start = drag.current;
    const node = track.current;
    if (!start || start.id !== id || !node) return;
    drag.current = undefined;
    if (!start.locked) return;
    const dx = x - start.x;
    const dir = dx < 0 ? -1 : 1;
    const speed = Math.abs(dx) / Math.max(1, performance.now() - start.time);
    const width = node.clientWidth;
    const commit = !cancelled && (dir < 0 || !weekHasToday)
      && (Math.abs(dx) > width * .24 || (Math.abs(dx) > 24 && speed > .45));
    const done = () => {
      node.style.transform = "";
      setPreview(false);
      if (commit) {
        haptic("selection");
        stepWeek(dir);
      }
    };
    if (reduced || !node.animate) return done();
    const anim = node.animate([{ transform: node.style.transform }, { transform: `translateX(${commit ? dir * width : 0}px)` }],
      { duration: 220, easing: MOTION_S_CURVE });
    settle.current = anim;
    anim.onfinish = () => { settle.current = undefined; done(); };
  };
  const neighbor = (dir: -1 | 1) => (
    <div className="mike-week-strip week-neighbor" aria-hidden="true" style={{ left: `${-dir * 100}%` }}>
      {days.map(key => {
        const date = addDays(key, 7 * dir);
        const [, , day] = date.split("-");
        return <span key={date} className={`mike-week-day${date > today ? " is-future" : ""}`}>
          <span className="mike-week-letter">{weekdays[new Date(date + "T12:00").getDay()]}</span>
          <span className="mike-week-chip">{Number(day)}</span>
        </span>;
      })}
    </div>
  );
  return (
    <div className="mike-week" data-page-swipe-ignore
      onClickCapture={event => {
        if (suppressClick.current && event.detail) { event.preventDefault(); event.stopPropagation(); }
      }}
      onPointerDown={event => {
        suppressClick.current = false;
        if (!event.isPrimary || event.button !== 0) return;
        settle.current?.finish();
        drag.current = { x: event.clientX, y: event.clientY, time: performance.now(), id: event.pointerId, locked: false };
      }}
      onPointerMove={event => {
        const start = drag.current;
        const node = track.current;
        if (!start || start.id !== event.pointerId || !node) return;
        const dx = event.clientX - start.x;
        if (!start.locked) {
          if (Math.abs(dx) < 7) return;
          if (Math.abs(dx) < Math.abs(event.clientY - start.y)) { drag.current = undefined; return; }
          start.locked = suppressClick.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setPreview(true);
        }
        const offset = weekHasToday && dx > 0 ? dx * .14 : Math.max(-node.clientWidth, Math.min(node.clientWidth, dx));
        node.style.transform = `translateX(${offset}px)`;
      }}
      onPointerUp={event => finish(event.clientX, event.pointerId)}
      onPointerCancel={event => finish(event.clientX, event.pointerId, true)}
    >
      <StripArrow dir={-1} onClick={() => stepWeek(-1)} />
      <div className="week-window"><div ref={track} className="week-track">
      {preview && neighbor(-1)}
      {preview && !weekHasToday && neighbor(1)}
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
      </div></div>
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
