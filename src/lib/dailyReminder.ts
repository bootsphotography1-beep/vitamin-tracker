import { addDays, isValidKey, localDateKey } from "./dates";
import { isValidTimeZone, localDateInZone, resolveLocalTime } from "./localTime";
import { isInsideQuietWindow } from "./mealPlan";
import type { MissedMealScheduleItem } from "./mealCheckInNotifications";
import type { NotificationPrivacyMode } from "./mealCheckInNotifications";
import { mealMoment } from "./mikeMealMoment";
import type { ReminderSchedule } from "./reminderSchedule";
import type { DiaryEntry } from "./storage";
import { t } from "../i18n";

export const DAILY_REMINDER_KEY = "mike:daily-reminder:v1";
export const OPEN_HOURS_KEY = "mike:open-hours:v1";

const MAX_OPEN_HOUR_ENTRIES = 60;
const OPEN_HOUR_RETENTION_DAYS = 30;
const USUAL_OPEN_WINDOW_DAYS = 14;
const USUAL_OPEN_MIN_DAYS = 3;
const ADAPT_AFTER_DAYS = 3;
const REMINDER_HORIZON_DAYS = 7;

export type DailyReminderSource = "first-log" | "usual-open" | "manual";

export interface DailyReminderSettings {
  enabled: boolean;
  hour: number;
  minute: number;
  source: DailyReminderSource;
  enabledAt: number;
}

export interface OpenHourEntry {
  dayKey: string;
  hour: number;
}

export interface EffectiveReminderTime {
  hour: number;
  minute: number;
  source: DailyReminderSource;
}

export interface BuildDailyReminderItemsInput {
  settings: DailyReminderSettings;
  openHours: readonly OpenHourEntry[];
  diary: readonly DiaryEntry[];
  now: Date;
  streakDays: number;
  schedule?: ReminderSchedule | null;
  /** The person's lock-screen choice; "private" hides the streak and meal. */
  privacyMode?: NotificationPrivacyMode;
}

export function defaultDailyReminder(): DailyReminderSettings {
  return {
    enabled: false,
    hour: 8,
    minute: 0,
    source: "first-log",
    enabledAt: 0,
  };
}

function isValidHour(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 23;
}

function isValidMinute(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 59;
}

function isValidSource(value: unknown): value is DailyReminderSource {
  return value === "first-log" || value === "usual-open" || value === "manual";
}

function parseDailyReminder(raw: unknown): DailyReminderSettings | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.enabled !== "boolean") return null;
  if (!isValidHour(candidate.hour)) return null;
  if (!isValidMinute(candidate.minute)) return null;
  if (!isValidSource(candidate.source)) return null;
  if (typeof candidate.enabledAt !== "number" || !Number.isFinite(candidate.enabledAt) || candidate.enabledAt < 0) {
    return null;
  }
  return {
    enabled: candidate.enabled,
    hour: candidate.hour,
    minute: candidate.minute,
    source: candidate.source,
    enabledAt: candidate.enabledAt,
  };
}

export function loadDailyReminder(): DailyReminderSettings {
  try {
    if (typeof window === "undefined" || !window.localStorage) return defaultDailyReminder();
    const raw = window.localStorage.getItem(DAILY_REMINDER_KEY);
    if (!raw) return defaultDailyReminder();
    return parseDailyReminder(JSON.parse(raw)) ?? defaultDailyReminder();
  } catch {
    return defaultDailyReminder();
  }
}

export function saveDailyReminder(settings: DailyReminderSettings): boolean {
  const valid = parseDailyReminder(settings);
  if (!valid) return false;
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    window.localStorage.setItem(DAILY_REMINDER_KEY, JSON.stringify(valid));
    return true;
  } catch {
    return false;
  }
}

/** Suggest the first daily reminder time from the person's first log, rounded down to the hour. */
export function suggestFirstReminderTime(firstLogAt: Date): { hour: number; minute: number } {
  if (!(firstLogAt instanceof Date) || Number.isNaN(firstLogAt.getTime())) {
    return { hour: 8, minute: 0 };
  }
  return { hour: firstLogAt.getHours(), minute: 0 };
}

function parseOpenHourEntry(raw: unknown): OpenHourEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.dayKey !== "string" || !isValidKey(candidate.dayKey)) return null;
  if (!isValidHour(candidate.hour)) return null;
  return { dayKey: candidate.dayKey, hour: candidate.hour };
}

export function loadOpenHours(): OpenHourEntry[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) return [];
    const raw = window.localStorage.getItem(OPEN_HOURS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: OpenHourEntry[] = [];
    for (const item of parsed) {
      const entry = parseOpenHourEntry(item);
      if (entry) entries.push(entry);
    }
    return entries;
  } catch {
    return [];
  }
}

/** Record an app open hour on-device (rolling 30-day window, max 60 entries). Never sent off-device. */
export function recordAppOpenHour(at: Date = new Date()): OpenHourEntry[] {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return loadOpenHours();
  const dayKey = localDateKey(at, 0);
  const hour = at.getHours();
  const cutoff = addDays(dayKey, -OPEN_HOUR_RETENTION_DAYS);

  const existing = loadOpenHours().filter(
    (entry) => entry.dayKey >= cutoff && !(entry.dayKey === dayKey && entry.hour === hour),
  );
  const next = [...existing, { dayKey, hour }].slice(-MAX_OPEN_HOUR_ENTRIES);

  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(OPEN_HOURS_KEY, JSON.stringify(next));
    }
  } catch {
    // Storage can be unavailable; return the computed list without throwing.
  }
  return next;
}

/** Most common opening hour over the last 14 days, counting each day once per hour.
 *  Returns null unless seen on at least 3 distinct days. */
export function usualOpenHour(list: readonly OpenHourEntry[], now: Date): number | null {
  const todayKey = localDateKey(now, 0);
  const windowStart = addDays(todayKey, -(USUAL_OPEN_WINDOW_DAYS - 1));
  const daysByHour = new Map<number, Set<string>>();

  for (const entry of list) {
    if (!entry || typeof entry.dayKey !== "string" || !isValidKey(entry.dayKey)) continue;
    if (!isValidHour(entry.hour)) continue;
    if (entry.dayKey < windowStart || entry.dayKey > todayKey) continue;
    const days = daysByHour.get(entry.hour) ?? new Set<string>();
    days.add(entry.dayKey);
    daysByHour.set(entry.hour, days);
  }

  let bestHour: number | null = null;
  let bestCount = USUAL_OPEN_MIN_DAYS - 1;
  for (let hour = 0; hour < 24; hour++) {
    const count = daysByHour.get(hour)?.size ?? 0;
    if (count > bestCount) {
      bestCount = count;
      bestHour = hour;
    }
  }
  return bestHour;
}

/** Effective daily reminder time: manual override always wins; otherwise adapts
 *  to usualOpenHour from day 4 onward when enough open-hour history exists. */
export function effectiveReminderTime(
  settings: DailyReminderSettings,
  openHours: readonly OpenHourEntry[],
  now: Date,
): EffectiveReminderTime {
  if (settings.source === "manual") {
    return { hour: settings.hour, minute: settings.minute, source: "manual" };
  }

  if (Number.isFinite(settings.enabledAt) && settings.enabledAt > 0) {
    const enabledDay = localDateKey(new Date(settings.enabledAt), 0);
    const todayKey = localDateKey(now, 0);
    const adaptDay = addDays(enabledDay, ADAPT_AFTER_DAYS);
    if (todayKey >= adaptDay) {
      const usual = usualOpenHour(openHours, now);
      if (usual !== null) {
        return { hour: usual, minute: 0, source: "usual-open" };
      }
    }
  }

  return { hour: settings.hour, minute: settings.minute, source: settings.source };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function greetingForHour(hour: number): string {
  if (hour < 12) return t("Morning!");
  if (hour < 17) return t("Afternoon!");
  return t("Evening!");
}

/** The meal a reminder at this time is about: "breakfast", "lunch",
 *  "dinner" or "a snack" (never a label like "late evening"). */
function reminderMealWord(hour: number, minute: number): string {
  const slot = mealMoment(new Date(2026, 0, 1, hour, minute, 0, 0)).slot;
  if (slot === "snacks") return t("a snack");
  if (slot === "breakfast") return t("breakfast");
  if (slot === "lunch") return t("lunch");
  if (slot === "dinner") return t("dinner");
  return slot;
}

/**
 * What the daily reminder says, in Mike's voice. `day` is the streak day the
 * reminder would continue ("Day 2 starts with breakfast…"); null when that is
 * not known yet (a reminder several days ahead) and 0 when there is no streak
 * to keep. The onboarding preview uses this same line.
 */
export function dailyReminderLine(hour: number, minute: number, day: number | null): string {
  const greeting = greetingForHour(hour);
  const meal = reminderMealWord(hour, minute);
  if (day === 0) return t("A new day: log one meal to start a streak.");
  if (day == null) return t("{greeting} Log {meal} in one tap.", { greeting, meal });
  return t("{greeting} Day {day} starts with {meal}. One tap keeps your streak.", { greeting, day, meal });
}

function resolveReminderInstant(
  dateKey: string,
  hour: number,
  minute: number,
  schedule?: ReminderSchedule | null,
): number | null {
  if (schedule && isValidTimeZone(schedule.timeZone)) {
    const resolved = resolveLocalTime(dateKey, `${pad2(hour)}:${pad2(minute)}`, schedule.timeZone);
    return resolved ? resolved.epochMs : null;
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

export function buildDailyReminderItems(input: BuildDailyReminderItemsInput): MissedMealScheduleItem[] {
  const { settings, openHours, diary, now, streakDays, schedule, privacyMode } = input;
  if (!settings.enabled) return [];

  const effective = effectiveReminderTime(settings, openHours, now);
  const hasScheduleZone = Boolean(schedule && isValidTimeZone(schedule.timeZone));
  const todayKey = hasScheduleZone
    ? localDateInZone(now.getTime(), schedule!.timeZone)
    : localDateKey(now);

  const hasLoggedToday = diary.some(
    (entry) => !entry.id.startsWith("demo-") && entry.date === todayKey,
  );
  const nowMs = now.getTime();
  const items: MissedMealScheduleItem[] = [];

  for (let offset = 0; offset < REMINDER_HORIZON_DAYS; offset++) {
    if (offset === 0 && hasLoggedToday) continue;
    const dateKey = addDays(todayKey, offset);
    const fireMs = resolveReminderInstant(dateKey, effective.hour, effective.minute, schedule);
    if (fireMs == null || fireMs <= nowMs) continue;
    if (hasScheduleZone && isInsideQuietWindow(fireMs, schedule!)) continue;

    // Only the next reminder knows the streak it continues: today's (the
    // streak runs through yesterday) or, once today is logged, tomorrow's.
    // Further out the streak depends on days not logged yet, and the items
    // are rebuilt whenever the diary changes.
    const next = offset === 0 || (offset === 1 && hasLoggedToday);
    const body = dailyReminderLine(effective.hour, effective.minute, next ? (streakDays > 0 ? streakDays + 1 : 0) : null);
    const slot = mealMoment(new Date(2026, 0, 1, effective.hour, effective.minute)).slot;
    items.push({
      id: `daily@${dateKey}`,
      kind: "daily",
      // Opens the log for that meal; a snack-time reminder opens the log.
      ...(slot === "breakfast" || slot === "lunch" || slot === "dinner" ? { mealSlot: slot } : {}),
      fireAt: new Date(fireMs).toISOString(),
      title: "Mike",
      subtitle: "",
      body,
      privacyMode: privacyMode ?? "progress",
    });
  }

  return items;
}
