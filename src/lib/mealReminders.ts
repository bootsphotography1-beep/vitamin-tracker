import { t } from "../i18n";
import { DEFAULT_MEAL_IDS, isDefaultMealId, isLogTarget, mealName, type DefaultMealId, type MealConfig } from "./diaryMeals";
import { addDaysToKey, localDateInZone, localTimeInZone, resolveLocalTime } from "./localTime";
import type { MissedMealScheduleItem, NotificationPrivacyMode } from "./mealCheckInNotifications";
import { isInsideQuietWindow } from "./mealPlan";
import { displayMealName } from "./mealDisplay";
import { isValidClockTime, type ReminderSchedule } from "./reminderSchedule";
import type { DiaryEntry } from "./storage";
import { createRowOwners } from "./sync/adapter";

type Log = Pick<DiaryEntry, "id" | "date" | "addedAt" | "meal">;
type Times = Record<DefaultMealId, string | null>;
export interface MealSettings {
  enabled: boolean;
  disabled: DefaultMealId[];
  times: Partial<Record<DefaultMealId, string>>;
}

export const MEAL_SETTINGS_KEY = "mike:meal-reminders:v1";
export const MEAL_TIMES_KEY = "mike:meal-deadlines:v1";

export function loadMealSettings(scope: string) {
  try {
    const raw = localStorage.getItem(MEAL_SETTINGS_KEY + scope);
    return raw ? readMealSettings(JSON.parse(raw)) : null;
  } catch { return readMealSettings(null); }
}

export function loadMealTimes(scope: string): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(MEAL_TIMES_KEY + scope) ?? "{}");
    return value && typeof value === "object" ? value : {};
  } catch { return {}; }
}

// Signing out can leave a previous account's rows on this device. Use the same
// ownership registry as diary sync, in one batch, without sending any data.
export function mealDiaryFor(diary: readonly Log[], userId: string | null) {
  try {
    const owners = createRowOwners(localStorage, sessionStorage);
    const keys = diary.map(entry => "entry:" + entry.id);
    const mine = userId ? owners.ownedBy(userId, keys) : new Set(owners.unowned(keys));
    return diary.filter((_, index) => mine.has(keys[index]));
  } catch { return []; }
}

export function readMealSettings(raw: unknown): MealSettings {
  const value = raw as Partial<MealSettings> | null;
  const times: MealSettings["times"] = {};
  for (const id of DEFAULT_MEAL_IDS) {
    const time = value?.times?.[id];
    if (time && isValidClockTime(time)) times[id] = time;
  }
  const disabled = value?.disabled;
  return { enabled: value?.enabled === true, disabled: Array.isArray(disabled) ? disabled.filter(isDefaultMealId) : [], times };
}

function minutes(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function clock(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, "0")).join(":");
}

// A multi-food meal casts one vote, even if its ingredients were logged separately.
export function learnMealTimes(diary: readonly Log[], now: Date, zone: string): Times {
  const today = localDateInZone(now.getTime(), zone);
  const start = addDaysToKey(today, -13);
  const times: Times = { breakfast: "08:00", lunch: "12:30", dinner: "18:30", snacks: null };
  const first = new Map<DefaultMealId, Map<string, number>>();
  for (const { date, addedAt, meal, id } of diary) {
    if (date < start || date > today || id.startsWith("demo-") || !isDefaultMealId(meal)
        || !Number.isFinite(addedAt) || addedAt <= 0 || addedAt > now.getTime()) continue;
    const days = first.get(meal) ?? new Map<string, number>();
    days.set(date, Math.min(days.get(date) ?? Infinity, addedAt));
    first.set(meal, days);
  }
  for (const [meal, days] of first) {
    const samples = [...days.values()].map(ms => minutes(localTimeInZone(ms, zone))).sort((a, b) => a - b);
    const mid = Math.floor(samples.length / 2);
    const median = Math.round((samples[mid] + samples[Math.floor((samples.length - 1) / 2)]) / 2);
    if (meal === "snacks") {
      const close = samples.filter(time => Math.abs(time - median) <= 60);
      if (close.length < 3 || close.length < samples.length * 2 / 3) continue;
    }
    times[meal] = clock(median);
  }
  return times;
}

export function reminderTime(usual: string | null, override?: string) {
  if (override) return override;
  if (!usual) return null;
  const due = minutes(usual) + 35;
  return due < 1440 ? clock(due) : null;
}

interface Inputs {
  settings: MealSettings;
  diary: readonly Log[];
  meals: MealConfig;
  schedule: ReminderSchedule;
  pausedDates?: readonly string[];
  privacyMode: NotificationPrivacyMode;
  now: Date;
}

export function buildMealReminders({ settings, diary, meals, schedule, pausedDates, privacyMode, now }: Inputs) {
  const items: MissedMealScheduleItem[] = [];
  if (!settings.enabled) return items;
  const zone = schedule.timeZone;
  const today = localDateInZone(now.getTime(), zone);
  const usual = learnMealTimes(diary, now, zone);
  const logged = new Set(diary.filter(row => row.date >= today && !row.id.startsWith("demo-"))
    .map(row => `${row.meal}@${row.date}`));
  for (const slot of DEFAULT_MEAL_IDS) {
    if (!isLogTarget(meals, slot) || settings.disabled.includes(slot)) continue;
    const time = reminderTime(usual[slot], settings.times[slot]);
    if (!time) continue;
    for (let offset = 0; offset < 7; offset++) {
      const date = addDaysToKey(today, offset);
      const id = `${slot}@${date}`;
      if (logged.has(id) || pausedDates?.includes(date)) continue;
      const fire = resolveLocalTime(date, time, zone)?.epochMs;
      if (fire == null || fire <= now.getTime() || isInsideQuietWindow(fire, schedule)) continue;
      const details = privacyMode === "progress";
      items.push({
        id, fireAt: new Date(fire).toISOString(), mealSlot: slot, kind: "meal", privacyMode,
        title: "Mike", subtitle: details ? "" : t("Time to log a meal."),
        body: details ? t("{meal}? Log it in 10 seconds.", { meal: displayMealName(mealName(meals, slot)) }) : t("Open Mike when you're ready."),
      });
    }
  }
  return items.sort((a, b) => a.fireAt.localeCompare(b.fireAt));
}

// iOS forgets dismissed requests. Keep elapsed deadlines across relaunches so
// editing a time cannot offer the same meal twice. Drop cancelled future times.
export function reconcileMealTimes(planned: MissedMealScheduleItem[], previous: Record<string, number>, now: number) {
  const times: Record<string, number> = {};
  for (const [id, due] of Object.entries(previous)) {
    if (due <= now && due > now - 2 * 86400000) times[id] = due;
  }
  const items = planned.filter(item => {
    if (item.kind !== "meal") return true;
    if (times[item.id]) return false;
    times[item.id] = Date.parse(item.fireAt);
    return true;
  });
  return { items, times };
}
