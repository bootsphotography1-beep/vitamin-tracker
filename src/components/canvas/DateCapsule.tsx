import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatDate, useT, weekdayNames } from "../../i18n";
import { addDays, formatLong, formatShort, relativeDay, relativeLabel, todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { useAppState } from "../../state/AppStateContext";
import { weekDays } from "../DateNav";
import { Icon } from "../ui/Icon";
import type { TodayTopCanvas } from "./slot";

/** The new top bar for Today and Trends, from the glass, spacing and date work (commit d0718374 on feat/mike-glassmorphism-depth-2026-12-24, held). The capsule is
 *  that component as it was built, with its frame apart so Train can fill it with weeks (RingTrain.tsx). Two things around it differ, so the shipped files stay as they are: the week's arithmetic is copied here instead of
 *  being shared with the date strip, and it makes its own room in the top bar instead of asking AppShell for it. If the capsule ships, take that commit. */

/** The room in the phone's top bar, left of the profile button. It stays while other tabs show, so the bar keeps its height. */
function useTopBar(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const bar = document.querySelector(".phone-shell .app-header");
    let room = bar?.querySelector<HTMLElement>(".mike-header-slot") ?? null;
    if (bar && !room) {
      room = document.createElement("div");
      room.className = "mike-header-slot";
      bar.prepend(room);
    }
    setSlot(room);
  }, []);
  return slot;
}

function useWeek() {
  const t = useT();
  const { state, dispatch } = useAppState();
  const weekdays = weekdayNames("short");
  const today = todayKey();
  const logged = new Set(state.diary.map((entry) => entry.date));
  const keys = weekDays(state.selectedDate);
  return {
    selectedIndex: Math.max(0, keys.indexOf(state.selectedDate)),
    weekHasToday: keys.includes(today) || keys[0] > today,
    stepWeek: (dir: -1 | 1) => {
      haptic("selection");
      const next = addDays(state.selectedDate, dir * 7);
      dispatch({ type: "setDate", date: next > today ? today : next });
    },
    days: keys.map((key) => {
      const [year, month, day] = key.split("-").map(Number);
      return {
        key,
        number: day,
        weekday: weekdays[new Date(year, month - 1, day).getDay()],
        selected: key === state.selectedDate,
        future: key > today,
        name: logged.has(key) ? t("{date}, food logged", { date: formatLong(key) }) : t("{date}, no food logged", { date: formatLong(key) }),
      };
    }),
  };
}

const asDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

interface Step { label: string; go: () => void; disabled?: boolean }
/** One capsule with a title and an arrow either side, and room beside it. The title unfolds a panel underneath. */
export function Frame({ title, detail, name, testId, prev, next, more, folded, beside, panel }: {
  title: string; detail: string;
  /** Read aloud for the title, and what makes a new one fade in. */
  name: string; testId: string; prev: Step; next: Step;
  /** A small arrow says there is more under the title. */
  more?: boolean;
  /** Closes the panel. */
  folded?: boolean;
  beside?: ReactNode;
  /** `done` closes it once the choice has been seen. */
  panel: (done: () => void) => ReactNode;
}) {
  const slot = useTopBar();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const closing = useRef<number | undefined>(undefined);

  const close = () => {
    window.clearTimeout(closing.current);
    setOpen(false);
  };
  const done = () => {
    // Long enough to see the choice arrive.
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(close, 320);
  };

  useEffect(() => () => window.clearTimeout(closing.current), []);
  useEffect(() => {
    if (folded) setOpen(false);
  }, [folded]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      toggle.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  // Leaving the tab takes the capsule out at once; a copy fades in its place, so the bar never blinks.
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !slot) return;
    return () => {
      if (typeof node.animate !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const ghost = node.cloneNode(true) as HTMLElement;
      ghost.classList.add("dc--leaving");
      ghost.inert = true;
      ghost.setAttribute("aria-hidden", "true");
      ghost.querySelectorAll("[id], [data-testid]").forEach((el) => {
        el.removeAttribute("id");
        el.removeAttribute("data-testid");
      });
      slot.append(ghost);
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "forwards" });
      fade.finished.catch(() => undefined).finally(() => ghost.remove());
    };
  }, [slot]);

  const arrow = (step: Step, icon: "chevronLeft" | "chevronRight") => (
    <button type="button" className="dc-arrow" aria-label={step.label} disabled={step.disabled} onClick={step.go}>
      <Icon name={icon} size={20} />
    </button>
  );
  const bar = (
    <div className="dc" ref={root} data-open={open ? "true" : undefined}>
      <div className="dc-bar">
        {arrow(prev, "chevronLeft")}
        <button
          type="button"
          ref={toggle}
          className="dc-date"
          data-testid={testId}
          aria-label={name}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            haptic("selection");
            window.clearTimeout(closing.current);
            setOpen(!open);
          }}
        >
          <span className="dc-label" key={name}>
            <span className="dc-title">{title}{more ? <Icon name="chevronDown" size={16} /> : null}</span>{" "}
            <span className="dc-detail">{detail}</span>
          </span>
        </button>
        {arrow(next, "chevronRight")}
      </div>
      {beside}

      <div id={panelId} className="dc-panel" {...(open ? {} : { inert: "" })}>{panel(done)}</div>
    </div>
  );
  return slot ? createPortal(bar, slot) : null;
}

/** Today's top bar: the day, with arrows that step a day, and Edit beside it. The week underneath has arrows of its own that step a week. */
function Capsule({ editing, onEdit }: { editing?: boolean; onEdit?: () => void }) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const date = state.selectedDate;
  const today = todayKey();
  const { days, selectedIndex, weekHasToday, stepWeek } = useWeek();
  const go = (key: string) => {
    haptic("selection");
    dispatch({ type: "setDate", date: key > today ? today : key });
  };
  const title = relativeLabel(date);

  return (
    <Frame
      title={title}
      // "Friday" already says the weekday, so the line under it is the date alone.
      detail={relativeDay(date) ? formatShort(date) : formatDate(asDate(date), { month: "long", day: "numeric" })}
      name={`${title}, ${formatLong(date)}`}
      testId="today-date"
      prev={{ label: t("Previous day"), go: () => go(addDays(date, -1)) }}
      next={{ label: t("Next day"), go: () => go(addDays(date, 1)), disabled: date >= today }}
      folded={editing}
      beside={/* While editing, the bottom bar's Done is the only way out, so Edit steps aside but keeps its place and its focus. */
        onEdit ? <button
        type="button"
        className="tw-head-edit dc-edit"
        data-testid="today-edit-toggle"
        data-editing={editing ? "true" : undefined}
        {...(editing ? { inert: "", "aria-hidden": true } : {})}
        onClick={onEdit}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M4 8h9M19 8h1M4 16h1M11 16h9" />
          <circle cx="16" cy="8" r="2.6" />
          <circle cx="8" cy="16" r="2.6" />
        </svg>
        <span className="sr-only">{t("Edit")}</span>
      </button> : null}
      panel={(done) => <>
        <div className="dc-month">
          <span>{formatDate(asDate(date), { month: "long", year: "numeric" })}</span>
          <button type="button" className="dc-arrow" aria-label={t("Previous week")} onClick={() => stepWeek(-1)}>
            <Icon name="chevronLeft" size={20} />
          </button>
          <button type="button" className="dc-arrow" aria-label={t("Next week")} disabled={weekHasToday} onClick={() => stepWeek(1)}>
            <Icon name="chevronRight" size={20} />
          </button>
        </div>
        <div className="dc-week" role="group" aria-label={t("Week")} style={{ "--week-index": selectedIndex } as CSSProperties}>
          <span className="dc-thumb" aria-hidden="true" />
          {days.map((day) => (
            <button
              key={day.key}
              type="button"
              className="dc-day"
              data-date={day.key}
              data-today={day.key === today ? "true" : undefined}
              aria-pressed={day.selected}
              disabled={day.future}
              aria-label={day.name}
              onClick={() => {
                go(day.key);
                done();
              }}
            >
              <small aria-hidden="true">{day.weekday}</small>
              <b aria-hidden="true">{day.number}</b>
            </button>
          ))}
        </div>
      </>}
    />
  );
}

/** While a finger pulls a neighbouring tab into view, only the page itself is drawn. */
export const DateCapsule = ({ preview, ...rest }: TodayTopCanvas) => preview ? null : <Capsule {...rest}/>;
/** Trends has the same bar, with nothing to edit. */
export const TrendsCapsule = ({ preview }: { preview: boolean }) => preview ? null : <Capsule/>;
/** The capsule holds the week, so the strip under the title goes. */
export const NoWeek = () => null;
