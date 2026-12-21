/** Local-date helpers. All dates are local-day ISO strings (YYYY-MM-DD);
 *  no UTC shifting, so a log made late evening stays on the local day.
 *  An optional day-cutoff hour (0..5 AM) lets night-shift or late-night users
 *  attribute hours before the cutoff to the previous logical day. */

import { formatDate, isEnglish, t } from "../i18n";

export const DAY_CUTOFF_HOUR_KEY = "mike:day-cutoff-hour:v1";
export const DAY_CUTOFF_EVENT = "mike:day-cutoff-changed";

export function normalizeCutoffHour(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 5) return 0;
  return n;
}

export function getDayCutoffHour(): number {
  try {
    if (typeof window === "undefined" || !window.localStorage) return 0;
    const raw = window.localStorage.getItem(DAY_CUTOFF_HOUR_KEY);
    if (raw == null) return 0;
    return normalizeCutoffHour(raw);
  } catch {
    return 0;
  }
}

export function setDayCutoffHour(hour: number): boolean {
  const clean = normalizeCutoffHour(hour);
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    window.localStorage.setItem(DAY_CUTOFF_HOUR_KEY, String(clean));
    window.dispatchEvent(new CustomEvent(DAY_CUTOFF_EVENT, { detail: clean }));
    return true;
  } catch {
    return false;
  }
}

export function localDateKey(d: Date = new Date(), cutoffHour: number = getDayCutoffHour()): string {
  const cutoff = normalizeCutoffHour(cutoffHour);
  const shifted = new Date(d.getTime());
  if (cutoff > 0 && shifted.getHours() < cutoff) {
    shifted.setDate(shifted.getDate() - 1);
  }
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, "0");
  const day = String(shifted.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayKey(cutoffHour: number = getDayCutoffHour()): string {
  return localDateKey(new Date(), cutoffHour);
}

export function addDays(key: string, delta: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + delta);
  // Explicit cutoffHour=0: calendar date arithmetic operates on pure dates (00:00).
  return localDateKey(date, 0);
}

export function isValidKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  // Format AND a real calendar date: "2026-02-31" must not pass, because a
  // draft frozen on such a key could never match any real local day.
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function formatShort(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  // English keeps its exact design format; other languages use their own order ("dom, 15 nov", "11月15日(日)").
  if (!isEnglish()) return formatDate(date, { weekday: "short", month: "short", day: "numeric" });
  return `${WEEKDAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${d}`;
}

export function formatLong(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (!isEnglish()) return formatDate(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  return `${WEEKDAYS_LONG[date.getDay()]}, ${MONTHS_LONG[date.getMonth()]} ${d}, ${y}`;
}

/** "Today" / "Yesterday" / weekday labels like the design ("Today · Sun, Nov 15"). */
export function relativeLabel(key: string): string {
  const today = todayKey();
  if (key === today) return t("Today");
  if (key === addDays(today, -1)) return t("Yesterday");
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (!isEnglish()) {
    // A weekday standing alone as a title: capitalized ("Domingo", not "domingo").
    const weekday = formatDate(date, { weekday: "long" });
    return weekday.charAt(0).toLocaleUpperCase() + weekday.slice(1);
  }
  return WEEKDAYS_LONG[date.getDay()];
}

/** "today" / "yesterday" for a day key, else null: for logic that used to
 *  compare relativeLabel() with "Today", which is translated now. */
export function relativeDay(key: string): "today" | "yesterday" | null {
  const today = todayKey();
  if (key === today) return "today";
  if (key === addDays(today, -1)) return "yesterday";
  return null;
}

export function isFuture(key: string): boolean {
  return key > todayKey();
}
