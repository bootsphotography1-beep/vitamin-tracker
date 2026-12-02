import {
  addDaysToKey,
  deviceTimeZone,
  formatTime12h,
  isValidTimeZone,
  localDateInZone,
  localTimeInZone,
  resolveLocalTime,
} from "./localTime";
import { slotForScheduledMeal } from "./mealContext";
import type { DiaryEntry } from "./storage";
import type { ReminderSchedule } from "./reminderSchedule";
import { defaultSchedule } from "./reminderSchedule";
import { isInsideQuietWindow, isPastBedtime } from "./mealPlan";
import type { DailyCheckInEntry } from "./dailyCheckIn";

export type MealCheckInSlot = "breakfast" | "lunch" | "dinner";
export type NotificationPrivacyMode = "private" | "progress";

export const NOTIFICATION_PRIVACY_KEY = "mike:notification-privacy:v1";

export interface MealCheckInInputs {
  schedule: ReminderSchedule | null;
  diary: readonly DiaryEntry[];
  energyLogged: number | null;
  energyTarget: number;
  streakDays: number;
  privacyMode: NotificationPrivacyMode;
  now: Date;
  pausedDates?: readonly string[];
}

export interface MealCheckInWidgetSnapshot {
  headline: string;
  timeRange: string | null;
  mealSlot: MealCheckInSlot | null;
  mealsLogged: number | null;
  energyLogged: number | null;
  energyTarget: number | null;
  streakDays: number | null;
  privacyMode: NotificationPrivacyMode;
  footer: string;
  /** When time alone makes the progress snapshot stale, in Unix milliseconds. */
  validUntil?: number;
}

export interface MissedMealScheduleItem {
  id: string;
  fireAt: string;
  /** Meal check-ins route by slot. Daily check-in items carry `kind` instead. */
  mealSlot?: MealCheckInSlot;
  kind?: "meal" | "daily-checkin";
  title: string;
  subtitle: string;
  body: string;
  privacyMode: NotificationPrivacyMode;
}

const MEAL_LABELS = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };
/** When the scheduled check-in reminder is delivered: meal time + 45 min. */
const CHECK_IN_DELAY_MS = 45 * 60_000;
/** A slot reads as "passing" from meal time + 30 min onwards. */
const PASSING_START_OFFSET_MS = 30 * 60_000;
/** ...and stops passing at meal time + 150 min (or the next boundary). */
const PASSING_END_OFFSET_MS = 150 * 60_000;

interface MealWindow {
  slot: MealCheckInSlot;
  date: string;
  start: number;
  fire: number;
  passingStart: number;
  end: number;
}

function isCheckInSlot(slot: string | null): slot is MealCheckInSlot {
  return slot === "breakfast" || slot === "lunch" || slot === "dinner";
}

function loggedSlotsByDate(entries: readonly DiaryEntry[]): Map<string, Set<MealCheckInSlot>> {
  const logged = new Map<string, Set<MealCheckInSlot>>();
  for (const entry of entries) {
    if (entry.id.startsWith("demo-") || !isCheckInSlot(entry.meal)) continue;
    const slots = logged.get(entry.date) ?? new Set<MealCheckInSlot>();
    slots.add(entry.meal);
    logged.set(entry.date, slots);
  }
  return logged;
}

function mealWindows(schedule: ReminderSchedule, today: string, pausedDates: readonly string[]): MealWindow[] {
  const { timeZone, quietFrom, quietUntil, bedtime } = schedule;
  const tomorrow = addDaysToKey(today, 1);
  const paused = new Set(pausedDates);
  const occurrences = [];

  // The previous anchor supplies any next-day meals that fall today. One
  // extra calendar day supplies a boundary for tomorrow's last window.
  for (let offset = -1; offset <= 2; offset++) {
    const anchor = addDaysToKey(today, offset);
    for (const meal of schedule.meals) {
      if (!meal.enabled) continue;
      const date = addDaysToKey(anchor, meal.dayOffset);
      const resolved = resolveLocalTime(date, meal.time, timeZone);
      if (resolved) {
        occurrences.push({ slot: slotForScheduledMeal(meal), date, anchor, start: resolved.epochMs });
      }
    }
  }
  occurrences.sort((a, b) => a.start - b.start);

  const windows: MealWindow[] = [];
  const covered = new Set<string>();
  for (const [index, { slot, date, anchor, start }] of occurrences.entries()) {
    if (!isCheckInSlot(slot) || date < today || date > tomorrow || paused.has(date) || paused.has(anchor)) continue;
    const key = `${date}|${slot}`;
    if (covered.has(key)) continue;

    const fire = start + CHECK_IN_DELAY_MS;
    if (isInsideQuietWindow(fire, schedule) || isPastBedtime(fire, date, schedule)) continue;
    const nextMeal = occurrences[index + 1]?.start ?? Infinity;
    const quietStart = quietFrom !== quietUntil ? resolveLocalTime(date, quietFrom, timeZone)?.epochMs : undefined;
    const dayBedtime = resolveLocalTime(date, bedtime, timeZone)?.epochMs ?? Infinity;
    const passingStart = start + PASSING_START_OFFSET_MS;
    const end = Math.min(
      start + PASSING_END_OFFSET_MS,
      nextMeal,
      quietStart != null && quietStart > start ? quietStart : Infinity,
      dayBedtime,
    );
    if (fire >= end) continue;
    windows.push({ slot, date, start, fire, passingStart, end });
    covered.add(key);
  }
  return windows;
}

export function buildMissedMealScheduleItems(input: MealCheckInInputs): MissedMealScheduleItem[] {
  const { schedule, diary, now, privacyMode, pausedDates = [] } = input;
  if (!schedule || !isValidTimeZone(schedule.timeZone)) return [];

  const today = localDateInZone(now.getTime(), schedule.timeZone);
  const logged = loggedSlotsByDate(diary);
  const showsProgress = privacyMode === "progress";
  return mealWindows(schedule, today, pausedDates)
    .filter(({ date, slot, fire }) => fire > now.getTime() && !logged.get(date)?.has(slot))
    .map(({ date, slot, fire }) => ({
      id: `${slot}@${date}`,
      fireAt: new Date(fire).toISOString(),
      mealSlot: slot,
      kind: "meal",
      title: "Mike",
      subtitle: showsProgress ? `${MEAL_LABELS[slot]} window is passing` : "Your meal idea is ready.",
      body: showsProgress ? `Open Mike to log ${slot}.` : "Open Mike to see it.",
      privacyMode,
    }));
}

/** Daily check-in reminders. Local wall-clock times in the schedule's zone. */
export const DAILY_CHECKIN_MIDDAY_TIME = "13:30";
export const DAILY_CHECKIN_EVENING_TIME = "18:00";

export type DailyCheckInReminderSlot = "midday" | "evening";

export interface DailyCheckInNotificationInput {
  schedule: ReminderSchedule | null;
  entries: readonly DailyCheckInEntry[];
  privacyMode: NotificationPrivacyMode;
  now: Date;
  pausedDates?: readonly string[];
}

export interface DailyCheckInScheduleItem extends MissedMealScheduleItem {
  kind: "daily-checkin";
  checkInSlot: DailyCheckInReminderSlot;
  title: "Mike";
}

/** The 13:30 midday question (today and tomorrow) and the optional 18:00
 *  nudge (today only). A day already answered gets no reminder, and a
 *  reminder that would land in quiet hours or past bedtime is dropped, the
 *  same cutoffs the meal check-ins use. Paused days get nothing. */
export function buildDailyCheckInScheduleItems(input: DailyCheckInNotificationInput): DailyCheckInScheduleItem[] {
  const { schedule, entries, privacyMode, now, pausedDates = [] } = input;
  if (!schedule || !isValidTimeZone(schedule.timeZone)) return [];

  const nowMs = now.getTime();
  const today = localDateInZone(nowMs, schedule.timeZone);
  const tomorrow = addDaysToKey(today, 1);
  const answered = new Set(entries.map((entry) => entry.date));
  const paused = new Set(pausedDates);
  const showsProgress = privacyMode === "progress";

  const candidates: Array<{ date: string; slot: DailyCheckInReminderSlot; time: string }> = [
    { date: today, slot: "midday", time: DAILY_CHECKIN_MIDDAY_TIME },
    { date: tomorrow, slot: "midday", time: DAILY_CHECKIN_MIDDAY_TIME },
    { date: today, slot: "evening", time: DAILY_CHECKIN_EVENING_TIME },
  ];

  const items: DailyCheckInScheduleItem[] = [];
  for (const { date, slot, time } of candidates) {
    if (answered.has(date) || paused.has(date)) continue;
    const fire = resolveLocalTime(date, time, schedule.timeZone)?.epochMs;
    if (fire == null || fire <= nowMs) continue;
    if (isInsideQuietWindow(fire, schedule) || isPastBedtime(fire, date, schedule)) continue;
    const midday = slot === "midday";
    items.push({
      id: `daily-checkin:${slot}@${date}`,
      fireAt: new Date(fire).toISOString(),
      kind: "daily-checkin",
      checkInSlot: slot,
      title: "Mike",
      subtitle: midday ? "Midday check-in" : "Check-in reminder",
      body: midday && showsProgress
        ? "Halfway through the day — how are you feeling?"
        : "How are you feeling today?",
      privacyMode,
    });
  }
  return items;
}

export function buildMealCheckInWidgetSnapshot(input: MealCheckInInputs): MealCheckInWidgetSnapshot {
  const { diary, energyLogged, energyTarget, now, pausedDates = [], streakDays } = input;
  if (input.privacyMode === "private") {
    return {
      headline: "Your meal idea is ready.",
      timeRange: null,
      mealSlot: null,
      mealsLogged: null,
      energyLogged: null,
      energyTarget: null,
      streakDays: null,
      privacyMode: "private",
      footer: "Open Mike to see it.",
    };
  }

  const schedule = input.schedule && isValidTimeZone(input.schedule.timeZone)
    ? input.schedule
    : defaultSchedule(deviceTimeZone() ?? "UTC");
  const nowMs = now.getTime();
  const today = localDateInZone(nowMs, schedule.timeZone);
  const logged = loggedSlotsByDate(diary);
  const mealsLogged = logged.get(today)?.size ?? 0;
  const allMealsLogged = mealsLogged === 3;
  const window = allMealsLogged ? undefined : mealWindows(schedule, today, pausedDates).find(
    ({ date, slot, end }) => !logged.get(date)?.has(slot) && nowMs < end,
  );

  let headline = allMealsLogged ? "All meals logged today" : "No meal check-ins right now";
  let timeRange: string | null = null;
  if (window) {
    const meal = MEAL_LABELS[window.slot];
    headline = window.date !== today ? `${meal} tomorrow`
      : nowMs >= window.passingStart ? `${meal} window is passing` : `${meal} check-in coming up`;
    const time = (ms: number) => formatTime12h(localTimeInZone(ms, schedule.timeZone));
    timeRange = `${time(window.start)} – ${time(window.end)}`;
  }

  const tomorrow = addDaysToKey(today, 1);
  const midnight = resolveLocalTime(tomorrow, "00:00", schedule.timeZone)
    ?? resolveLocalTime(tomorrow, "01:00", schedule.timeZone);
  const windowChange = window ? (nowMs < window.passingStart ? window.passingStart : window.end) : Infinity;
  const validUntil = Math.min(midnight?.epochMs ?? nowMs + 60 * 60_000, windowChange);

  return {
    headline,
    timeRange,
    mealSlot: window?.slot ?? null,
    mealsLogged,
    energyLogged,
    energyTarget,
    streakDays,
    privacyMode: "progress",
    footer: `${mealsLogged} of 3 meals logged today · ${energyLogged == null ? "—" : Math.round(energyLogged).toLocaleString("en-US")} kcal`,
    validUntil,
  };
}
