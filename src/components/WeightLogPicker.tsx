import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t, useT } from "../i18n";
import { haptic } from "../lib/haptics";

/** Height of one wheel row in px. Must match `--wl-item` in weight-log.css. */
export const WHEEL_ITEM_PX = 40;

export interface WheelOption {
  key: string | number;
  label: string;
}

interface WheelColumnProps {
  /** Spoken name of the column ("Month", "Hour", …). */
  label: string;
  testId: string;
  options: readonly WheelOption[];
  index: number;
  onIndex: (next: number) => void;
  /** Bump to re-centre the column on `index` even when the selection did not change
   *  (a pick that was pulled back to a limit leaves the column scrolled past it). */
  syncToken?: number;
}

/** One scroll-snapping column. Scrolling selects the row under the centre band
 *  (silently: no haptic per crossed row); tapping a row selects it (the global
 *  choice haptic gives that tap its one tick); the arrow, page, Home and End keys
 *  step it with one tick each. */
function WheelColumn({ label, testId, options, index, onIndex, syncToken = 0 }: WheelColumnProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const indexRef = useRef(index);
  indexRef.current = index;
  const lastKey = options.length > 0 ? options[options.length - 1].key : "";
  const firstKey = options.length > 0 ? options[0].key : "";

  // Keep the scroll position on the selection (first paint, a keyboard step,
  // a clamp, or a list that grew at the top).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = index * WHEEL_ITEM_PX;
    if (Math.round(el.scrollTop / WHEEL_ITEM_PX) !== index) el.scrollTop = target;
  }, [index, options.length, firstKey, lastKey, syncToken]);

  const move = (next: number, withHaptic: boolean) => {
    const clamped = Math.max(0, Math.min(options.length - 1, next));
    if (clamped === indexRef.current) return;
    if (withHaptic) haptic("selection");
    onIndex(clamped);
  };

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    move(Math.round(el.scrollTop / WHEEL_ITEM_PX), false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowDown") next = indexRef.current + 1;
    else if (event.key === "ArrowUp") next = indexRef.current - 1;
    else if (event.key === "PageDown") next = indexRef.current + 5;
    else if (event.key === "PageUp") next = indexRef.current - 5;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = options.length - 1;
    if (next == null) return;
    event.preventDefault();
    move(next, true);
  };

  const activeId = `${testId}-opt-${index}`;
  return (
    <div
      ref={ref}
      className="weight-log-wheel-col"
      data-testid={testId}
      role="listbox"
      tabIndex={0}
      aria-label={t(label)}
      aria-activedescendant={activeId}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
    >
      {options.map((option, i) => (
        <div
          key={option.key}
          id={`${testId}-opt-${i}`}
          role="option"
          aria-selected={i === index}
          className={`weight-log-wheel-opt${i === index ? " is-selected" : ""}`}
          data-testid={`${testId}-opt`}
          onClick={() => move(i, false)}
        >
          {option.label}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- dates -- */

interface YMD { y: number; m: number; d: number }

export function parseDateKey(dateKey: string): YMD | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  return parts ? { y: Number(parts[1]), m: Number(parts[2]), d: Number(parts[3]) } : null;
}

function keyOf({ y, m, d }: YMD): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Days in a calendar month (leap years included). */
function daysInMonth(y: number, m: number): number {
  return new Date(y, m, 0).getDate();
}

function localKey(at: Date): string {
  return keyOf({ y: at.getFullYear(), m: at.getMonth() + 1, d: at.getDate() });
}

/** "Today" / "Yesterday" by local calendar math, else a short localized date
 *  ("Thu, Dec 3"; the year is added only for another year). */
export function formatDateValue(dateKey: string, now: Date = new Date()): string {
  const ymd = parseDateKey(dateKey);
  if (!ymd) return dateKey;
  if (dateKey === localKey(now)) return t("Today");
  if (dateKey === localKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return t("Yesterday");
  const at = new Date(ymd.y, ymd.m - 1, ymd.d);
  return at.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(ymd.y !== now.getFullYear() ? { year: "numeric" as const } : null),
  });
}

/** "Now" while the time is still the one captured on open, else "8:15 PM". */
export function formatTimeValue(hhmm: string, defaultHhmm: string): string {
  if (hhmm === defaultHhmm) return t("Now");
  const at = new Date(2000, 0, 1, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
  return at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

type DateField = "month" | "day" | "year";

/** Month / day / year in the device's own order. */
function dateFieldOrder(): DateField[] {
  try {
    const order = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(new Date(2000, 10, 20))
      .map((part) => part.type)
      .filter((type): type is DateField => type === "month" || type === "day" || type === "year");
    if (order.length === 3) return order;
  } catch {
    // Fall through to the default order.
  }
  return ["month", "day", "year"];
}

/** Years shown below the selected year before the list grows by another block. */
const YEAR_BLOCK = 40;

export interface DateWheelProps {
  dateKey: string;
  /** Latest selectable day (today); nothing after it can be chosen. */
  maxKey: string;
  onChange: (dateKey: string) => void;
}

/** Month / day / year wheels. A day later than `maxKey` cannot be reached: the
 *  lists stop at it, and a change that would overshoot is pulled back to it.
 *  The year wheel has no fixed lower bound: it grows as it nears its top. */
export function DateWheel({ dateKey, maxKey, onChange }: DateWheelProps) {
  const t = useT();
  const max = parseDateKey(maxKey) ?? { y: new Date().getFullYear(), m: 12, d: 31 };
  const current = parseDateKey(dateKey) ?? max;
  const [yearFloor, setYearFloor] = useState(() => Math.min(current.y, max.y) - YEAR_BLOCK);

  const years: WheelOption[] = [];
  for (let y = yearFloor; y <= max.y; y += 1) years.push({ key: y, label: String(y) });
  const monthCount = current.y === max.y ? max.m : 12;
  const months: WheelOption[] = Array.from({ length: monthCount }, (_, i) => ({
    key: i + 1,
    label: new Date(2000, i, 1).toLocaleDateString(undefined, { month: "short" }),
  }));
  const dayCount = current.y === max.y && current.m === max.m ? max.d : daysInMonth(current.y, current.m);
  const days: WheelOption[] = Array.from({ length: dayCount }, (_, i) => ({ key: i + 1, label: String(i + 1) }));

  const commit = (next: YMD) => {
    const month = Math.min(next.m, next.y === max.y ? max.m : 12);
    let day = Math.min(next.d, daysInMonth(next.y, month));
    if (next.y === max.y && month === max.m) day = Math.min(day, max.d);
    onChange(keyOf({ y: next.y, m: month, d: day }));
  };

  const columns: Record<DateField, ReactNode> = {
    month: (
      <WheelColumn
        key="month"
        label={t("Month")}
        testId="weight-log-wheel-month"
        options={months}
        index={Math.min(current.m, monthCount) - 1}
        onIndex={(i) => commit({ ...current, m: i + 1 })}
      />
    ),
    day: (
      <WheelColumn
        key="day"
        label={t("Day")}
        testId="weight-log-wheel-day"
        options={days}
        index={Math.min(current.d, dayCount) - 1}
        onIndex={(i) => commit({ ...current, d: i + 1 })}
      />
    ),
    year: (
      <WheelColumn
        key="year"
        label={t("Year")}
        testId="weight-log-wheel-year"
        options={years}
        index={current.y - yearFloor}
        onIndex={(i) => {
          const y = yearFloor + i;
          if (y - yearFloor < 10) setYearFloor(y - YEAR_BLOCK);
          commit({ ...current, y });
        }}
      />
    ),
  };

  return (
    <div className="weight-log-wheel" data-testid="weight-log-date-wheel" role="group" aria-label={t("Choose date")}>
      {dateFieldOrder().map((field) => columns[field])}
    </div>
  );
}

/* ---------------------------------------------------------------- times -- */

function uses12Hour(): boolean {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
  } catch {
    return true;
  }
}

function periodLabels(): [string, string] {
  try {
    const fmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", hour12: true });
    const label = (hour: number) => fmt.formatToParts(new Date(2000, 0, 1, hour)).find((p) => p.type === "dayPeriod")?.value;
    return [label(1) ?? "AM", label(13) ?? "PM"];
  } catch {
    return ["AM", "PM"];
  }
}

export interface TimeWheelProps {
  /** `HH:mm`, 24 h. */
  value: string;
  onChange: (hhmm: string) => void;
  /** Latest selectable `HH:mm` right now (today: the current local time), or null
   *  for no limit (a past day). Read at every pick, so it is always current. */
  maxTime?: () => string | null;
}

/** `candidate`, or the latest valid time when it is later than `limit`. */
export function clampTime(candidate: string, limit: string | null | undefined): string {
  return limit && candidate > limit ? limit : candidate;
}

/** Hour / minute (/ AM-PM, in a 12-hour locale) wheels over an `HH:mm` value.
 *  A pick later than `maxTime()` lands on that latest valid time instead. */
export function TimeWheel({ value, onChange, maxTime }: TimeWheelProps) {
  const t = useT();
  const [syncToken, setSyncToken] = useState(0);
  const h24 = Math.min(23, Math.max(0, Number(value.slice(0, 2)) || 0));
  const minute = Math.min(59, Math.max(0, Number(value.slice(3, 5)) || 0));
  const twelve = uses12Hour();
  const [am, pm] = periodLabels();
  const emit = (h: number, m: number) => {
    const candidate = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    const next = clampTime(candidate, maxTime?.());
    // Pulled back to the limit: re-centre the wheels, even if the value is unchanged.
    if (next !== candidate) setSyncToken((n) => n + 1);
    onChange(next);
  };

  const minutes: WheelOption[] = Array.from({ length: 60 }, (_, i) => ({ key: i, label: String(i).padStart(2, "0") }));
  const minuteCol = (
    <WheelColumn
      key="minute"
      label={t("Minute")}
      testId="weight-log-wheel-minute"
      options={minutes}
      index={minute}
      syncToken={syncToken}
      onIndex={(i) => emit(h24, i)}
    />
  );

  if (!twelve) {
    const hours: WheelOption[] = Array.from({ length: 24 }, (_, i) => ({ key: i, label: String(i).padStart(2, "0") }));
    return (
      <div className="weight-log-wheel" data-testid="weight-log-time-wheel" role="group" aria-label={t("Choose time")}>
        <WheelColumn
          label={t("Hour")}
          testId="weight-log-wheel-hour"
          options={hours}
          index={h24}
          syncToken={syncToken}
          onIndex={(i) => emit(i, minute)}
        />
        {minuteCol}
      </div>
    );
  }

  const isPm = h24 >= 12;
  const hours: WheelOption[] = Array.from({ length: 12 }, (_, i) => ({ key: i + 1, label: String(i + 1) }));
  const periods: WheelOption[] = [
    { key: "am", label: am },
    { key: "pm", label: pm },
  ];
  return (
    <div className="weight-log-wheel" data-testid="weight-log-time-wheel" role="group" aria-label={t("Choose time")}>
      <WheelColumn
        label={t("Hour")}
        testId="weight-log-wheel-hour"
        options={hours}
        index={(h24 % 12 === 0 ? 12 : h24 % 12) - 1}
        syncToken={syncToken}
        onIndex={(i) => emit(((i + 1) % 12) + (isPm ? 12 : 0), minute)}
      />
      {minuteCol}
      <WheelColumn
        label={t("AM or PM")}
        testId="weight-log-wheel-period"
        options={periods}
        index={isPm ? 1 : 0}
        syncToken={syncToken}
        onIndex={(i) => emit((h24 % 12) + (i === 1 ? 12 : 0), minute)}
      />
    </div>
  );
}
