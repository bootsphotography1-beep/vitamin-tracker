import { formatDate, t } from "../i18n";
import { applyTimeInputToDate, timestampToTimeInput } from "./format";
import { addDays, formatShort, todayKey } from "./dates";
import { defaultLogMeal, isLogTarget, resolveLogMeal, type MealConfig, type MealId } from "./diaryMeals";

/** Where and when a food is logged: the meal, the day and the time of day.
 *  `time` is an "HH:mm" string, or "" for "now" (the time the person taps Log). */
export interface LogWhen {
  meal: MealId;
  date: string;
  time: string;
}

/** "08:12" for the given moment. */
export function timeInputOf(ms: number): string {
  return timestampToTimeInput(ms);
}

/** The timestamp a new log is stamped with. An untouched time ("") is the current clock time, put on the
 *  chosen day, so a log for another day still lands at a real time of day. */
export function whenTimestamp(date: string, time: string, nowMs: number = Date.now()): number {
  return applyTimeInputToDate(nowMs, date, time || timeInputOf(nowMs));
}

/** "8:12 AM" from an "HH:mm" value, or from the current time when there is none. */
export function clockLabel(time: string, nowMs: number = Date.now()): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  const d = new Date(nowMs);
  if (match) d.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return formatDate(d, { hour: "numeric", minute: "2-digit" });
}

/** "Today", "Yesterday", otherwise the short date ("Thu, Nov 19"). Compared on
 *  the date keys, not on relativeLabel's text, so a translated dates.ts cannot
 *  break the comparison. */
export function dayName(date: string): string {
  const today = todayKey();
  if (date === today) return t("Today");
  if (date === addDays(today, -1)) return t("Yesterday");
  return formatShort(date);
}

/** "Today, 8:12 AM": the text of the time pill. */
export function whenLabel(date: string, time: string, nowMs: number = Date.now()): string {
  return t("{day}, {time}", { day: dayName(date), time: clockLabel(time, nowMs) });
}

/** The meal a mike://log?meal=<id> deep link opens on: a visible meal as named, otherwise (hidden, unknown) the first visible
 *  meal. A link with no meal at all returns undefined and the search picks its own default. */
export function deepLinkMeal(config: MealConfig, raw: unknown): MealId | undefined {
  return typeof raw === "string" && raw !== "" ? resolveLogMeal(config, raw) : undefined;
}

/** The meal the + button logs into: the `data-meal` of the row it was pressed from when that is a visible log target,
 *  else the clock's meal (the first visible meal when that default is hidden). */
export function addButtonMeal(config: MealConfig, attr: string | null | undefined, now?: Date): MealId {
  return attr && isLogTarget(config, attr) ? attr : defaultLogMeal(now, config);
}
