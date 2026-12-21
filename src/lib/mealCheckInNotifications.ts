import { formatNumber, t } from "../i18n";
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
import { getMealConfig, isLogTarget, type MealConfig } from "./diaryMeals";
import type { ReminderSchedule } from "./reminderSchedule";
import { defaultSchedule } from "./reminderSchedule";
import { isInsideQuietWindow, isPastBedtime } from "./mealPlan";
import { mealIdeasEnabled } from "./mikeFeatures";
import { glp1MealCopy, glp1WeeklyCopy, WEEKLY_PRIVATE_COPY, WIDGET_WEEKLY_HEADLINE } from "./glp1Copy";
import { reminderCadence, tailorsReminders, type Glp1Profile } from "./glp1Profile";
import { PRIVATE_PAYLOAD_TITLE } from "./notificationPayload";
import type { BuddyId } from "../state/buddyStore";

export type MealCheckInSlot = "breakfast" | "lunch" | "dinner";
export type NotificationPrivacyMode = "private" | "progress";

export const NOTIFICATION_PRIVACY_KEY = "mike:notification-privacy:v1";

/** Meal reminders are scheduled only for people who answered Yes to GLP-1 (owner
 *  decision, 2026-12-10). No, and unanswered, keep today's behaviour: reminders off. */
export function mealRemindersEnabled(profile: Glp1Profile | null | undefined): boolean {
  return tailorsReminders(profile);
}

/** The Weekly rhythm check-in is delivered at this local time on Sunday. */
export const WEEKLY_CHECK_IN_TIME = "18:00";
const SUNDAY = 0;

export interface MealCheckInInputs {
  schedule: ReminderSchedule | null;
  diary: readonly DiaryEntry[];
  energyLogged: number | null;
  energyTarget: number;
  streakDays: number;
  privacyMode: NotificationPrivacyMode;
  now: Date;
  pausedDates?: readonly string[];
  /** The GLP-1 profile (device only). Null or unanswered, or No, keeps today's reminders. */
  glp1?: Glp1Profile | null;
  /** The buddy who speaks tailored reminders. Null falls back to Mike. */
  buddy?: BuddyId | null;
  /** The person's meals (default: this device's). A check-in is never scheduled for a default meal they hid. */
  meals?: MealConfig;
}

export interface MealCheckInWidgetSnapshot {
  headline: string;
  /** A private widget may offer a meal idea only while the feature is on. */
  ideaHeadline?: string;
  timeRange: string | null;
  mealSlot: MealCheckInSlot | null;
  mealsLogged: number | null;
  /** How many meals the day counts (the widget's "x of n meals"); absent in older snapshots, which counted 3. */
  mealsTotal?: number | null;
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
  /** Meal check-ins route by slot. The weekly check-in has no slot. */
  mealSlot?: MealCheckInSlot;
  /** "daily" is the opt-in daily reminder: its slot is optional. */
  kind?: "meal" | "weekly" | "daily";
  title: string;
  subtitle: string;
  body: string;
  privacyMode: NotificationPrivacyMode;
}

const MEAL_LABELS = {
  get breakfast() { return t("Breakfast"); },
  get lunch() { return t("Lunch"); },
  get dinner() { return t("Dinner"); },
};
/** The meal word as it reads mid-sentence ("Open Mike to log lunch."). */
const MEAL_WORDS = {
  get breakfast() { return t("breakfast"); },
  get lunch() { return t("lunch"); },
  get dinner() { return t("dinner"); },
};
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

/** Check-in copy and widget deep links keep the default meal names, but a hidden default has no check-in at all. */
const CHECK_IN_SLOTS: readonly MealCheckInSlot[] = ["breakfast", "lunch", "dinner"];
function visibleCheckInSlots(config: MealConfig): Set<MealCheckInSlot> {
  return new Set(CHECK_IN_SLOTS.filter((slot) => isLogTarget(config, slot)));
}

function loggedSlotsByDate(entries: readonly DiaryEntry[], visible: ReadonlySet<MealCheckInSlot>): Map<string, Set<MealCheckInSlot>> {
  const logged = new Map<string, Set<MealCheckInSlot>>();
  for (const entry of entries) {
    if (entry.id.startsWith("demo-") || !isCheckInSlot(entry.meal) || !visible.has(entry.meal)) continue;
    const slots = logged.get(entry.date) ?? new Set<MealCheckInSlot>();
    slots.add(entry.meal);
    logged.set(entry.date, slots);
  }
  return logged;
}

function mealWindows(
  schedule: ReminderSchedule,
  today: string,
  pausedDates: readonly string[],
  visible: ReadonlySet<MealCheckInSlot>,
): MealWindow[] {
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
    if (!isCheckInSlot(slot) || !visible.has(slot) || date < today || date > tomorrow || paused.has(date) || paused.has(anchor)) continue;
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

/** Does the diary hold a water log for this day? The catalogue has no plain-water
 *  food yet, so until one exists this is false and hydration copy stays generic. */
export function hasWaterLog(diary: readonly DiaryEntry[], date: string): boolean {
  return diary.some(
    (entry) => entry.date === date && !entry.id.startsWith("demo-") && entry.name.trim().toLowerCase() === "water",
  );
}

function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function buildMissedMealScheduleItems(input: MealCheckInInputs): MissedMealScheduleItem[] {
  const { schedule, diary, now, privacyMode, pausedDates = [] } = input;
  if (!schedule || !isValidTimeZone(schedule.timeZone)) return [];

  if (reminderCadence(input.glp1) === "weekly-check-in") return weeklyCheckInItems(input, schedule);

  const today = localDateInZone(now.getTime(), schedule.timeZone);
  const visible = visibleCheckInSlots(input.meals ?? getMealConfig());
  const logged = loggedSlotsByDate(diary, visible);
  const showsProgress = privacyMode === "progress";
  // Tailoring only ever reaches the progress copy. The private lock-screen copy stays the owner-approved constant.
  const tailored = showsProgress && tailorsReminders(input.glp1);
  return mealWindows(schedule, today, pausedDates, visible)
    .filter(({ date, slot, fire }) => fire > now.getTime() && !logged.get(date)?.has(slot))
    .map(({ date, slot, fire }) => {
      const item: MissedMealScheduleItem = {
        id: `${slot}@${date}`,
        fireAt: new Date(fire).toISOString(),
        mealSlot: slot,
        kind: "meal",
        title: "Mike",
        subtitle: showsProgress ? t("{meal} window is passing", { meal: MEAL_LABELS[slot] }) : t("Time to log a meal."),
        body: showsProgress ? t("Open Mike to log {meal}.", { meal: MEAL_WORDS[slot] }) : t("Open Mike when you're ready."),
        privacyMode,
      };
      if (!tailored) return item;
      const copy = glp1MealCopy(input.buddy ?? null, slot, hasWaterLog(diary, date));
      return { ...item, title: copy.title, subtitle: copy.subtitle, body: copy.body };
    });
}

/** The Weekly cadence: one check-in on the next Sunday (or today, if it is still ahead).
 *  Quiet hours, bedtime and pauses apply exactly as they do to meal check-ins. */
function weeklyCheckInItems(input: MealCheckInInputs, schedule: ReminderSchedule): MissedMealScheduleItem[] {
  const { now, privacyMode, pausedDates = [] } = input;
  const today = localDateInZone(now.getTime(), schedule.timeZone);
  const paused = new Set(pausedDates);
  const showsProgress = privacyMode === "progress";
  const items: MissedMealScheduleItem[] = [];
  // Eight local days always reach the next Sunday.
  for (let offset = 0; offset <= 7; offset++) {
    const date = addDaysToKey(today, offset);
    if (weekdayOfKey(date) !== SUNDAY || paused.has(date)) continue;
    const fire = resolveLocalTime(date, WEEKLY_CHECK_IN_TIME, schedule.timeZone)?.epochMs;
    if (fire == null || fire <= now.getTime()) continue;
    if (isInsideQuietWindow(fire, schedule) || isPastBedtime(fire, date, schedule)) continue;
    const copy = showsProgress
      ? glp1WeeklyCopy(input.buddy ?? null)
      : { title: PRIVATE_PAYLOAD_TITLE, ...WEEKLY_PRIVATE_COPY };
    items.push({
      id: `weekly@${date}`,
      fireAt: new Date(fire).toISOString(),
      kind: "weekly",
      title: copy.title,
      subtitle: copy.subtitle,
      body: copy.body,
      privacyMode,
    });
  }
  return items;
}

export function buildMealCheckInWidgetSnapshot(input: MealCheckInInputs): MealCheckInWidgetSnapshot {
  const { diary, energyLogged, energyTarget, now, pausedDates = [], streakDays } = input;
  if (input.privacyMode === "private") {
    return {
      headline: t("Time to log a meal."),
      ...(mealIdeasEnabled() ? { ideaHeadline: t("Your meal idea is ready.") } : {}),
      timeRange: null,
      mealSlot: null,
      mealsLogged: null,
      energyLogged: null,
      energyTarget: null,
      streakDays: null,
      privacyMode: "private",
      footer: t("Open Mike when you're ready."),
    };
  }

  const schedule = input.schedule && isValidTimeZone(input.schedule.timeZone)
    ? input.schedule
    : defaultSchedule(deviceTimeZone() ?? "UTC");
  const nowMs = now.getTime();
  const today = localDateInZone(nowMs, schedule.timeZone);
  const visible = visibleCheckInSlots(input.meals ?? getMealConfig());
  const logged = loggedSlotsByDate(diary, visible);
  const mealsLogged = logged.get(today)?.size ?? 0;
  const allMealsLogged = visible.size > 0 && mealsLogged === visible.size;
  // A Weekly GLP-1 user gets no meal windows: the widget shows the weekly check-in instead.
  const weekly = reminderCadence(input.glp1) === "weekly-check-in";
  const window = weekly || allMealsLogged ? undefined : mealWindows(schedule, today, pausedDates, visible).find(
    ({ date, slot, end }) => !logged.get(date)?.has(slot) && nowMs < end,
  );

  let headline = weekly
    ? WIDGET_WEEKLY_HEADLINE
    : allMealsLogged ? t("All meals logged today") : t("No meal check-ins right now");
  let timeRange: string | null = null;
  if (window) {
    const meal = MEAL_LABELS[window.slot];
    headline = window.date !== today ? t("{meal} tomorrow", { meal })
      : nowMs >= window.passingStart ? t("{meal} window is passing", { meal }) : t("{meal} check-in coming up", { meal });
    const time = (ms: number) => formatTime12h(localTimeInZone(ms, schedule.timeZone));
    timeRange = t("{start} – {end}", { start: time(window.start), end: time(window.end) });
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
    mealsTotal: visible.size,
    energyLogged,
    energyTarget,
    streakDays,
    privacyMode: "progress",
    footer: t("{logged} of {total} meals logged today · {energy} kcal", {
      logged: mealsLogged,
      total: visible.size,
      energy: energyLogged == null ? "—" : formatNumber(Math.round(energyLogged)),
    }),
    validUntil,
  };
}
