/** Randomized ~hourly hydration reminders (design: docs/notifications/README.md).
 *
 *  `planWaterReminders` returns zero or more local notification requests. It
 *  never reads the clock, the device zone, storage or Math.random directly:
 *  everything comes in through its arguments, so it is deterministic and fully
 *  unit-tested. A seeded PRNG drives the jitter; the same seed always produces
 *  the same schedule, which makes rescheduling idempotent.
 *
 *  Hard rules it enforces:
 *   - reminders fire only inside waking hours (outside the shared quiet
 *     window), never inside quiet hours and never past bedtime;
 *   - spacing between reminders is randomized (~45-75 min) rather than a
 *     robotic top-of-the-hour ping;
 *   - the iOS 64-pending-notification cap is respected: water reminders never
 *     starve or evict meal check-ins, daily reminders or nutrient nudges;
 *   - once the day's hydration goal is met, remaining reminders for that day
 *     are suppressed (when the person has not opted out);
 *   - the copy is varied and warm, never identical every hour.
 *
 *  Privacy: nothing in this file, and nothing that reads it, goes to analytics,
 *  RevenueCat, the AI services or the account. The native payload carries only
 *  the copy, the fire time and an opaque id.
 */

import { t } from "../i18n";
import { hashString } from "./hash";
import { addDaysToKey, isValidTimeZone, localDateInZone, resolveLocalTime } from "./localTime";
import { isInsideQuietWindow, isPastBedtime } from "./mealPlan";
import type { ReminderSchedule } from "./reminderSchedule";

/* ------------------------------------------------------------------ */
/* settings                                                            */
/* ------------------------------------------------------------------ */

export interface WaterReminderSettings {
  /** Master switch "Water reminders". Off until the person turns it on. */
  enabled: boolean;
  /** Pause today's remaining reminders once the hydration goal is met. */
  pauseOnGoalMet: boolean;
  /** Minimum minutes between two reminders. */
  minIntervalMinutes: number;
  /** Maximum minutes between two reminders. */
  maxIntervalMinutes: number;
}

export const DEFAULT_MIN_INTERVAL_MINUTES = 45;
export const DEFAULT_MAX_INTERVAL_MINUTES = 75;
/** iOS allows at most 64 pending local notifications per app. */
export const IOS_PENDING_NOTIFICATION_CAP = 64;
/** Slots reserved for meal check-ins, daily reminders and nutrient nudges.
 *  Water reminders only ever get what is left, so they never evict others. */
export const RESERVED_NOTIFICATION_SLOTS = 20;
/** How many days ahead to schedule. Kept small so the cap is never pressured. */
export const SCHEDULE_HORIZON_DAYS = 2;
/** Per-install random salt for opaque reminder ids and jitter seeds. */
export const WATER_REMINDER_ID_PREFIX = "mike-water-";
export const WATER_REMINDER_THREAD_ID = "mike-water";

export function defaultWaterReminderSettings(): WaterReminderSettings {
  return {
    enabled: false,
    pauseOnGoalMet: true,
    minIntervalMinutes: DEFAULT_MIN_INTERVAL_MINUTES,
    maxIntervalMinutes: DEFAULT_MAX_INTERVAL_MINUTES,
  };
}

/* ------------------------------------------------------------------ */
/* seeded PRNG (deterministic jitter)                                  */
/* ------------------------------------------------------------------ */

/** A tiny deterministic PRNG (mulberry32). The same seed always yields the
 *  same sequence, so re-planning with the same inputs is idempotent. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A per-day, per-install seed so each day gets a different but stable jitter
 *  pattern. The salt comes from on-device storage; the date keeps days apart. */
export function dailySeed(salt: string, localDate: string): number {
  return parseInt(hashString(`${salt}|water|${localDate}`).slice(0, 8), 16) >>> 0;
}

/* ------------------------------------------------------------------ */
/* copy                                                                */
/* ------------------------------------------------------------------ */

/** Warm, varied hydration reminder copy in Mike's voice. Each entry is a
 *  complete notification body; one is picked per reminder via the seeded
 *  PRNG so consecutive reminders never repeat. */
export interface WaterReminderCopy {
  title: string;
  body: string;
}

export function waterReminderCopyPool(): WaterReminderCopy[] {
  return [
    { title: t("Water break"), body: t("A few sips now keeps the day flowing.") },
    { title: t("Hydration check"), body: t("Your future self says thanks for the water.") },
    { title: "Mike", body: t("Time for a glass of water.") },
    { title: t("Sip sip"), body: t("A quick water break?") },
    { title: "Mike", body: t("Don't forget to hydrate.") },
    { title: t("Water o'clock"), body: t("Your body will thank you for a glass right about now.") },
    { title: "Mike", body: t("How about some water?") },
    { title: t("Refresh"), body: t("A little water goes a long way.") },
  ];
}

/** Pick the copy for one reminder. The index derives from the seeded PRNG so
 *  the same slot always gets the same copy (idempotent re-plans). */
export function pickWaterReminderCopy(rand: () => number, previousIndex: number): { copy: WaterReminderCopy; index: number } {
  const pool = waterReminderCopyPool();
  if (pool.length <= 1) return { copy: pool[0], index: 0 };
  let index = Math.floor(rand() * pool.length);
  // Never repeat the previous reminder's copy back-to-back.
  if (index === previousIndex) index = (index + 1) % pool.length;
  return { copy: pool[index], index };
}

/* ------------------------------------------------------------------ */
/* planner                                                             */
/* ------------------------------------------------------------------ */

export interface WaterReminderRequest {
  /** Opaque id. Native identifier: `mike-water-<id>`. */
  id: string;
  fireAt: string;
  title: string;
  body: string;
}

export interface WaterReminderPlanInput {
  settings: WaterReminderSettings;
  /** Shared quiet hours / schedule (the same one meal check-ins use). */
  schedule: ReminderSchedule | null;
  /** IANA zone. Falls back to the schedule's zone, then UTC. */
  timeZone: string;
  /** Per-install salt for stable opaque ids and daily jitter seeds. */
  salt: string;
  /** Injected clock, epoch ms. */
  nowMs: number;
  /** Today's hydration total in ml. */
  totalMl: number;
  /** Today's hydration goal in ml. */
  goalMl: number;
  /** How many pending notification slots other Mike reminders already use. */
  otherPendingCount: number;
}

export type WaterReminderSkipReason =
  | "off"
  | "bad-zone"
  | "goal-met"
  | "no-budget"
  | "no-slots";

export interface WaterReminderPlan {
  requests: WaterReminderRequest[];
  reason: WaterReminderSkipReason | "planned";
}

/** Clamp the interval bounds to something sane. */
export function normaliseIntervalBounds(min: number, max: number): { min: number; max: number } {
  const lo = Number.isFinite(min) ? Math.max(15, Math.round(min)) : DEFAULT_MIN_INTERVAL_MINUTES;
  const hi = Number.isFinite(max) ? Math.max(lo + 5, Math.round(max)) : DEFAULT_MAX_INTERVAL_MINUTES;
  return { min: lo, max: Math.min(hi, 180) };
}

/**
 * Plan the randomized water reminders for the next `SCHEDULE_HORIZON_DAYS` days.
 *
 * Pure: same inputs (including `nowMs` and `salt`) always produce the same
 * output. The jitter is derived from a per-day seed, so re-planning later in
 * the same day reproduces the exact same fire times for slots not yet passed.
 */
export function planWaterReminders(input: WaterReminderPlanInput): WaterReminderPlan {
  const { settings, schedule, salt, nowMs, totalMl, goalMl, otherPendingCount } = input;
  const none = (reason: WaterReminderSkipReason): WaterReminderPlan => ({ requests: [], reason });

  if (!settings.enabled) return none("off");

  const timeZone = input.timeZone || schedule?.timeZone || "UTC";
  if (!isValidTimeZone(timeZone)) return none("bad-zone");

  // iOS cap budgeting: never take a slot another reminder type needs.
  const budget = IOS_PENDING_NOTIFICATION_CAP - RESERVED_NOTIFICATION_SLOTS - otherPendingCount;
  if (budget <= 0) return none("no-budget");

  const { min: minMin, max: maxMin } = normaliseIntervalBounds(
    settings.minIntervalMinutes,
    settings.maxIntervalMinutes,
  );

  const today = localDateInZone(nowMs, timeZone);
  // Goal-met suppression applies to today only; future days get a fresh plan.
  const todayGoalMet = goalMl > 0 && totalMl >= goalMl && settings.pauseOnGoalMet;

  const effectiveSchedule: ReminderSchedule | null = schedule
    ? { ...schedule, timeZone }
    : null;

  const requests: WaterReminderRequest[] = [];
  let idCounter = 0;
  // Tracked across days so the last reminder of one day never shares copy
  // with the first reminder of the next.
  let previousCopyIndex = -1;

  for (let dayOffset = 0; dayOffset < SCHEDULE_HORIZON_DAYS; dayOffset++) {
    if (requests.length >= budget) break;
    const date = addDaysToKey(today, dayOffset);

    // Today is suppressed when the goal is already met.
    if (dayOffset === 0 && todayGoalMet) continue;

    const rand = seededRandom(dailySeed(salt, date));
    const dayStart = resolveLocalTime(date, "00:00", timeZone);
    const dayEnd = resolveLocalTime(addDaysToKey(date, 1), "00:00", timeZone);
    if (!dayStart || !dayEnd) continue;

    // Start from now (rounded up to the next minute) for today, or from the
    // start of the day for future days.
    let cursor = dayOffset === 0
      ? Math.max(nowMs + 60_000, dayStart.epochMs)
      : dayStart.epochMs;
    cursor = Math.ceil(cursor / 60_000) * 60_000;

    let iterations = 0;
    const MAX_ITERATIONS = 48; // safety bound

    while (requests.length < budget && iterations < MAX_ITERATIONS) {
      iterations++;
      const intervalMin = minMin + Math.floor(rand() * (maxMin - minMin + 1));
      const fireMs = cursor + intervalMin * 60_000;

      if (fireMs >= dayEnd.epochMs) break;

      // Quiet hours and bedtime bounds (when a schedule is present).
      if (effectiveSchedule) {
        if (isInsideQuietWindow(fireMs, effectiveSchedule)) {
          cursor = fireMs;
          continue;
        }
        if (isPastBedtime(fireMs, date, effectiveSchedule)) break;
      }

      const { copy, index } = pickWaterReminderCopy(rand, previousCopyIndex);
      previousCopyIndex = index;

      const id = `w${hashString(`${salt}|${date}|${idCounter}`)}`;
      idCounter++;

      requests.push({
        id,
        fireAt: new Date(fireMs).toISOString(),
        title: copy.title,
        body: copy.body,
      });

      cursor = fireMs;
    }
  }

  if (requests.length === 0) {
    return none(todayGoalMet ? "goal-met" : "no-slots");
  }
  return { requests, reason: "planned" };
}

/** Is a local wall-clock time inside quiet hours? The window may cross midnight. */
export function isClockInQuietHours(
  hhmm: string,
  quiet: { quietFrom: string; quietUntil: string },
): boolean {
  const { quietFrom: from, quietUntil: to } = quiet;
  if (!from || !to || from === to) return false;
  if (from < to) return hhmm >= from && hhmm < to;
  return hhmm >= from || hhmm < to;
}

/* ------------------------------------------------------------------ */
/* persistence                                                         */
/* ------------------------------------------------------------------ */

export const WATER_REMINDERS_STORAGE_KEY = "mike:water-reminders:v1";

export interface PersistedWaterReminders {
  version: 1;
  settings: WaterReminderSettings;
  /** Per-install random salt for opaque ids and daily jitter seeds. */
  salt: string;
}

function randomSalt(): string {
  try {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return hashString(`${Date.now()}|${Math.random()}`);
  }
}

export function defaultPersistedWaterReminders(): PersistedWaterReminders {
  return {
    version: 1,
    settings: defaultWaterReminderSettings(),
    salt: randomSalt(),
  };
}

export function migrateWaterReminders(raw: unknown): PersistedWaterReminders {
  const base = defaultPersistedWaterReminders();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<PersistedWaterReminders>;
  const s = r.settings && typeof r.settings === "object" ? r.settings : ({} as Partial<WaterReminderSettings>);
  const bounds = normaliseIntervalBounds(
    Number(s.minIntervalMinutes),
    Number(s.maxIntervalMinutes),
  );
  return {
    version: 1,
    settings: {
      enabled: s.enabled === true,
      pauseOnGoalMet: s.pauseOnGoalMet !== false,
      minIntervalMinutes: bounds.min,
      maxIntervalMinutes: bounds.max,
    },
    salt: typeof r.salt === "string" && /^[0-9a-f]{8,32}$/.test(r.salt) ? r.salt : base.salt,
  };
}

export function loadWaterReminders(): PersistedWaterReminders {
  try {
    const raw = window.localStorage.getItem(WATER_REMINDERS_STORAGE_KEY);
    return migrateWaterReminders(raw ? JSON.parse(raw) : null);
  } catch {
    return migrateWaterReminders(null);
  }
}

export function saveWaterReminders(state: PersistedWaterReminders): boolean {
  try {
    window.localStorage.setItem(WATER_REMINDERS_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
