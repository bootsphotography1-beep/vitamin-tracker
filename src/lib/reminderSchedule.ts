import { CONSENT_VERSION, DEFAULT_LEAD_MINUTES, MAX_LEAD_MINUTES, MIN_LEAD_MINUTES } from "../data/planVersions";
import { isValidTimeZone, resolveLocalTime } from "./localTime";
import { t } from "../i18n";

/** The user's own meal rhythm.
 *
 *  Everything here is user-authored or an editable example until the user
 *  presses "Save schedule". Saving the schedule never turns reminders on —
 *  reminder planning has its own explicit consent. */

export interface ScheduleMeal {
  /** Stable id. Never changes when the meal is renamed or re-timed, so a
   *  plan revision keeps pointing at the same logical occurrence. */
  id: string;
  /** The user's own name for the meal. */
  name: string;
  /** Local wall-clock time, "HH:mm". */
  time: string;
  /** 0 = the same day as the schedule anchor, 1 = the next day. */
  dayOffset: 0 | 1;
  enabled: boolean;
}

export interface ReminderSchedule {
  id: string;
  meals: ScheduleMeal[];
  /** Local wall-clock time, "HH:mm". */
  bedtime: string;
  /** Quiet window start, "HH:mm". May cross midnight. */
  quietFrom: string;
  /** Quiet window end, "HH:mm". May cross midnight. */
  quietUntil: string;
  /** IANA zone, e.g. "Europe/Berlin". */
  timeZone: string;
  /** Bumped on every save. A change invalidates outstanding plans. */
  revision: number;
  savedAt: number;
}

export interface ReminderConsent {
  /** The consent policy version this consent was given against. */
  version: string;
  granted: boolean;
  grantedAt: number | null;
  revokedAt: number | null;
}

export interface ReminderPreferences {
  /** Minutes before the meal that the idea is prepared. */
  leadMinutes: number;
}

export type LedgerState = "offered" | "skipped" | "snoozed" | "done";

export interface LedgerEntry {
  /** The stable logical occurrence key. */
  occurrenceKey: string;
  mealId: string;
  localDate: string;
  state: LedgerState;
  /** ISO instant the snooze is due, when state === "snoozed". */
  snoozeUntil: string | null;
  /** Which candidate of the opportunity's list is shown. */
  candidateIndex: number;
  updatedAt: number;
}

export type Ledger = Record<string, LedgerEntry>;

export interface PersistedReminders {
  version: 1;
  schedule: ReminderSchedule | null;
  consent: ReminderConsent;
  preferences: ReminderPreferences;
  ledger: Ledger;
  /** Local dates whose plan the user paused. */
  pausedDates: string[];
  planRevision: number;
  /** Version fingerprint of the last plan, so a stale plan is detectable. */
  inputRevision: string | null;
  /** Quiet hours set before any meal schedule exists (nutrient nudges' Settings).
   *  A saved schedule's quietFrom/quietUntil win; both are kept in step. */
  quietHours?: { quietFrom: string; quietUntil: string } | null;
}

export const REMINDERS_STORAGE_KEY = "bloom:reminders:v1";

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidClockTime(value: string): boolean {
  return typeof value === "string" && TIME_RE.test(value);
}

export function defaultConsent(): ReminderConsent {
  return { version: CONSENT_VERSION, granted: false, grantedAt: null, revokedAt: null };
}

export function defaultReminderPreferences(): ReminderPreferences {
  return { leadMinutes: DEFAULT_LEAD_MINUTES };
}

/** The editable example schedule. It is not saved until the user saves it,
 *  and it never enables reminders by itself. */
export function defaultSchedule(timeZone: string): ReminderSchedule {
  return {
    id: "schedule-default",
    meals: [
      { id: "meal-breakfast", name: t("Breakfast"), time: "08:00", dayOffset: 0, enabled: true },
      { id: "meal-lunch", name: t("Lunch"), time: "12:30", dayOffset: 0, enabled: true },
      { id: "meal-dinner", name: t("Dinner"), time: "18:30", dayOffset: 0, enabled: true },
    ],
    bedtime: "22:30",
    quietFrom: "21:30",
    quietUntil: "07:00",
    timeZone,
    revision: 0,
    savedAt: 0,
  };
}

export function defaultPersistedReminders(): PersistedReminders {
  return {
    version: 1,
    schedule: null,
    consent: defaultConsent(),
    preferences: defaultReminderPreferences(),
    ledger: {},
    pausedDates: [],
    planRevision: 0,
    inputRevision: null,
    quietHours: null,
  };
}

export interface ScheduleIssue {
  /** Which field the issue belongs to. */
  field: "meals" | "time" | "bedtime" | "quiet" | "timeZone" | "chronology";
  /** Index of the offending meal, when the issue is meal-specific. */
  mealIndex?: number;
  message: string;
}

/** Validate a schedule before it is saved. */
export function validateSchedule(schedule: ReminderSchedule): ScheduleIssue[] {
  const issues: ScheduleIssue[] = [];

  if (!schedule.meals.length) {
    issues.push({ field: "meals", message: t("Add at least one meal.") });
  }
  schedule.meals.forEach((meal, index) => {
    if (!meal.name.trim()) {
      issues.push({ field: "meals", mealIndex: index, message: t("Give this meal a name.") });
    } else if (meal.name.trim().length > 60) {
      issues.push({ field: "meals", mealIndex: index, message: t("Keep the meal name under 60 characters.") });
    }
    if (!isValidClockTime(meal.time)) {
      issues.push({ field: "time", mealIndex: index, message: t("Use a time like 8:00 AM.") });
    }
    if (meal.dayOffset !== 0 && meal.dayOffset !== 1) {
      issues.push({ field: "meals", mealIndex: index, message: t("A meal is either on this day or the next day.") });
    }
  });

  if (!isValidClockTime(schedule.bedtime)) {
    issues.push({ field: "bedtime", message: t("Use a time like 10:30 PM for bedtime.") });
  }
  if (!isValidClockTime(schedule.quietFrom) || !isValidClockTime(schedule.quietUntil)) {
    issues.push({ field: "quiet", message: t("Use times like 9:30 PM and 7:00 AM for quiet hours.") });
  }
  if (!isValidTimeZone(schedule.timeZone)) {
    issues.push({ field: "timeZone", message: t("We don't recognise that time zone.") });
  }

  if (issues.length === 0) {
    const order = chronologyIssue(schedule);
    if (order) issues.push(order);
  }
  return issues;
}

/** Reference dates used to check the user's own meal order.
 *
 *  Two fixed dates (mid-January and mid-July) cover both daylight-saving
 *  regimes in both hemispheres without depending on the current date, so the
 *  check is deterministic. */
export const CHRONOLOGY_REFERENCE_DATES = ["2026-01-15", "2026-07-15"];

/** The user's meal order must be chronological on the days they anchor to.
 *
 *  Meals are never reordered by clock: if a later meal sits earlier in the
 *  day, the user is asked to mark it as the next day instead. */
export function chronologyIssue(schedule: ReminderSchedule): ScheduleIssue | null {
  for (const reference of CHRONOLOGY_REFERENCE_DATES) {
    const instants: { index: number; epochMs: number }[] = [];
    schedule.meals.forEach((meal, index) => {
      if (!meal.enabled) return;
      const date = meal.dayOffset === 1 ? shiftDate(reference, 1) : reference;
      const resolved = resolveLocalTime(date, meal.time, schedule.timeZone);
      // A local time that does not exist on this reference date (a daylight
      // saving gap) is skipped rather than guessed.
      if (!resolved) return;
      instants.push({ index, epochMs: resolved.epochMs });
    });
    for (let i = 1; i < instants.length; i++) {
      if (instants[i].epochMs < instants[i - 1].epochMs) {
        const meal = schedule.meals[instants[i].index];
        return {
          field: "chronology",
          mealIndex: instants[i].index,
          message: t("{meal} is earlier in the day than the meal before it. Mark it as the next day, or move it later.", { meal: meal.name }),
        };
      }
    }
  }
  return null;
}

function shiftDate(key: string, delta: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + delta);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** Clamp and validate the user-editable lead time. */
export function normaliseLeadMinutes(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_LEAD_MINUTES;
  return Math.min(MAX_LEAD_MINUTES, Math.max(MIN_LEAD_MINUTES, Math.round(raw)));
}

export function isValidLeadMinutes(raw: number): boolean {
  return Number.isFinite(raw) && raw >= MIN_LEAD_MINUTES && raw <= MAX_LEAD_MINUTES;
}

/* ------------------------------------------------------------------ */
/* persistence                                                         */
/* ------------------------------------------------------------------ */

/** Read the reminder state, migrating anything older and failing closed to
 *  safe defaults. A missing or unreadable store never loses the diary. */
export function loadReminders(): { state: PersistedReminders; error: string | null } {
  try {
    const raw = window.localStorage.getItem(REMINDERS_STORAGE_KEY);
    if (!raw) return { state: defaultPersistedReminders(), error: null };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return { state: defaultPersistedReminders(), error: t("Saved reminder settings were unreadable.") };
    }
    return { state: migrateReminders(parsed as Partial<PersistedReminders>), error: null };
  } catch {
    return { state: defaultPersistedReminders(), error: t("Saved reminder settings were unreadable.") };
  }
}

/** Save the reminder state. Returns null on success or an error message. */
export function saveReminders(state: PersistedReminders): string | null {
  try {
    window.localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(state));
    return null;
  } catch {
    return t("Your reminder settings couldn't be saved. Your changes are still here.");
  }
}

/** Migrate a stored payload to the current shape. Unknown or broken rows
 *  are dropped rather than trusted. */
export function migrateReminders(raw: Partial<PersistedReminders>): PersistedReminders {
  const base = defaultPersistedReminders();
  if (!raw || typeof raw !== "object") return base;

  const consent = raw.consent && typeof raw.consent === "object" ? raw.consent : base.consent;
  const preferences =
    raw.preferences && typeof raw.preferences === "object" ? raw.preferences : base.preferences;

  return {
    version: 1,
    schedule: sanitiseSchedule(raw.schedule),
    consent: {
      version: typeof consent.version === "string" ? consent.version : CONSENT_VERSION,
      granted: Boolean(consent.granted),
      grantedAt: typeof consent.grantedAt === "number" ? consent.grantedAt : null,
      revokedAt: typeof consent.revokedAt === "number" ? consent.revokedAt : null,
    },
    preferences: {
      leadMinutes: isValidLeadMinutes(Number(preferences.leadMinutes))
        ? Math.round(Number(preferences.leadMinutes))
        : DEFAULT_LEAD_MINUTES,
    },
    ledger: sanitiseLedger(raw.ledger),
    pausedDates: Array.isArray(raw.pausedDates)
      ? raw.pausedDates.filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))
      : [],
    planRevision: typeof raw.planRevision === "number" && raw.planRevision >= 0 ? raw.planRevision : 0,
    inputRevision: typeof raw.inputRevision === "string" ? raw.inputRevision : null,
    quietHours:
      raw.quietHours && typeof raw.quietHours === "object"
        && isValidClockTime(raw.quietHours.quietFrom) && isValidClockTime(raw.quietHours.quietUntil)
        ? { quietFrom: raw.quietHours.quietFrom, quietUntil: raw.quietHours.quietUntil }
        : null,
  };
}

function sanitiseSchedule(schedule: unknown): ReminderSchedule | null {
  if (!schedule || typeof schedule !== "object") return null;
  const s = schedule as Partial<ReminderSchedule>;
  if (!Array.isArray(s.meals)) return null;
  const meals: ScheduleMeal[] = [];
  for (const meal of s.meals) {
    if (!meal || typeof meal !== "object") continue;
    const m = meal as Partial<ScheduleMeal>;
    if (typeof m.id !== "string" || !m.id) continue;
    if (typeof m.name !== "string") continue;
    if (typeof m.time !== "string" || !isValidClockTime(m.time)) continue;
    meals.push({
      id: m.id,
      name: m.name,
      time: m.time,
      dayOffset: m.dayOffset === 1 ? 1 : 0,
      enabled: m.enabled === false ? false : true,
    });
  }
  if (!meals.length) return null;
  return {
    id: typeof s.id === "string" ? s.id : "schedule-default",
    meals,
    bedtime: typeof s.bedtime === "string" && isValidClockTime(s.bedtime) ? s.bedtime : "22:30",
    quietFrom: typeof s.quietFrom === "string" && isValidClockTime(s.quietFrom) ? s.quietFrom : "21:30",
    quietUntil: typeof s.quietUntil === "string" && isValidClockTime(s.quietUntil) ? s.quietUntil : "07:00",
    timeZone: typeof s.timeZone === "string" && isValidTimeZone(s.timeZone) ? s.timeZone : "UTC",
    revision: typeof s.revision === "number" && s.revision >= 0 ? s.revision : 0,
    savedAt: typeof s.savedAt === "number" ? s.savedAt : 0,
  };
}

function sanitiseLedger(ledger: unknown): Ledger {
  const out: Ledger = {};
  if (!ledger || typeof ledger !== "object") return out;
  for (const [key, value] of Object.entries(ledger as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const e = value as Partial<LedgerEntry>;
    if (typeof e.occurrenceKey !== "string" || e.occurrenceKey !== key) continue;
    const state = e.state;
    if (state !== "offered" && state !== "skipped" && state !== "snoozed" && state !== "done") continue;
    out[key] = {
      occurrenceKey: e.occurrenceKey,
      mealId: typeof e.mealId === "string" ? e.mealId : "",
      localDate: typeof e.localDate === "string" ? e.localDate : "",
      state,
      snoozeUntil: typeof e.snoozeUntil === "string" ? e.snoozeUntil : null,
      candidateIndex: typeof e.candidateIndex === "number" && e.candidateIndex >= 0 ? Math.floor(e.candidateIndex) : 0,
      updatedAt: typeof e.updatedAt === "number" ? e.updatedAt : 0,
    };
  }
  return out;
}
