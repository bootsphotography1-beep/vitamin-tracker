/** Apple Health bridge (design: docs/design/mike-personalized-nutrition).
 *
 *  The native `MikeHealth` plugin supplies active energy and workout summaries:
 *
 *   - Outside native iOS every call is a NO-OP or reports the platform as
 *     UNAVAILABLE. It never pretends to have read health data, and it
 *     never throws "not supported" at the UI.
 *   - The plugin is reached through the Capacitor global the native shell
 *     injects (`window.Capacitor.Plugins.MikeHealth`). There is no root
 *     dependency on @capacitor/core here: the web build must not need it.
 *   - Active energy is read on opt-in for the selected day. Only the separate
 *     workout activity feature stores an aggregate from the bridge.
 *   - A permission error from the native side is NOT swallowed — it reaches
 *     the UI so the screen can offer help and retry. Only the unsupported
 *     platform answers "false" quietly. */

import type { ActivityLevel } from "./nutritionTargets";

export const APPLE_HEALTH_PLUGIN_NAME = "MikeHealth";

/** Opt-in for the daily active-calories total. */
export const APPLE_HEALTH_ENABLED_KEY = "bloom:apple-health-enabled:v1";
export const APPLE_HEALTH_ENABLED_EVENT = "mike:apple-health-enabled";

export interface MikeHealthAvailability {
  available: boolean;
}

export interface MikeHealthActiveEnergy {
  /** The local-day total in kcal, or null when the day has no samples. */
  kilocalories: number | null;
}

interface MikeHealthPlugin {
  availability(): Promise<MikeHealthAvailability>;
  requestAccess(): Promise<unknown>;
  activeEnergy(options: { date: string }): Promise<MikeHealthActiveEnergy>;
  /** Present only in a build whose native plugin reports the workouts. */
  workoutSummary?(options: { days: number }): Promise<unknown>;
}

interface CapacitorGlobal {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
}

/** The injected Capacitor global, or null in a plain browser. */
function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { Capacitor?: CapacitorGlobal };
  return w.Capacitor ?? null;
}

/** The registered plugin object, whatever the platform says. */
function registeredPlugin(): MikeHealthPlugin | null {
  const candidate = capacitorGlobal()?.Plugins?.[APPLE_HEALTH_PLUGIN_NAME];
  if (!candidate || typeof candidate !== "object") return null;
  return candidate as MikeHealthPlugin;
}

/** The platform id Capacitor reports, or null when it reports none. */
function platformId(): string | null {
  const cap = capacitorGlobal();
  if (!cap) return null;
  if (typeof cap.getPlatform === "function") {
    try {
      return cap.getPlatform();
    } catch {
      return null;
    }
  }
  return null;
}

/** The plugin, but only on native iOS.
 *
 *  The plugin is iOS-only, so its presence on a bridge that does not
 *  report a platform is treated as iOS. A bridge that reports web or
 *  android is never iOS, even if something is registered under the name. */
function nativePlugin(): MikeHealthPlugin | null {
  const plugin = registeredPlugin();
  if (!plugin) return null;
  const platform = platformId();
  if (platform === "android" || platform === "web") return null;
  return plugin;
}

/** A local-day key (YYYY-MM-DD), the only date the bridge accepts. */
function isLocalDayKey(date: string): boolean {
  return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date);
}

/** Whether Apple Health can be offered on this device.
 *
 *  False in the browser (the platform-unavailable state), false when the
 *  native plugin reports the platform as unavailable. It never throws:
 *  a bridge that fails here simply cannot offer the connection. */
export async function isAppleHealthAvailable(): Promise<boolean> {
  const plugin = nativePlugin();
  if (!plugin) return false;
  try {
    const result = await plugin.availability();
    return Boolean(result?.available);
  } catch {
    return false;
  }
}

/** Ask for read access to active energy and workouts.
 *
 *  A no-op outside native iOS. Inside the app, a permission error is
 *  deliberately NOT caught: the screen needs it to show the request-error
 *  state with help and retry. */
export async function requestAppleHealthAccess(): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin) return;
  await plugin.requestAccess();
}

/** The active energy burned on a local day, in kcal.
 *
 *  Null when the connection was never enabled (the read only happens on
 *  opt-in), when the platform cannot serve it, when the date is not a
 *  local-day key, or when the day simply has no samples. Nothing is
 *  cached: two reads are two questions to the bridge. */
export async function readAppleHealthActiveEnergy(date: string): Promise<number | null> {
  if (!isAppleHealthEnabled()) return null;
  const plugin = nativePlugin();
  if (!plugin) return null;
  if (!isLocalDayKey(date)) return null;
  const result = await plugin.activeEnergy({ date });
  const kilocalories = result?.kilocalories;
  if (typeof kilocalories !== "number" || !Number.isFinite(kilocalories) || kilocalories < 0) return null;
  return kilocalories;
}

/** Whether the person enabled the connection on this device. */
export function isAppleHealthEnabled(): boolean {
  try {
    return window.localStorage.getItem(APPLE_HEALTH_ENABLED_KEY) === "true";
  } catch {
    return false;
  }
}

/** Store the person's enablement preference.
 *
 *  Returns false if the preference could not be saved. */
export function setAppleHealthEnabled(enabled: boolean): boolean {
  try {
    if (enabled) {
      window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
    } else {
      window.localStorage.removeItem(APPLE_HEALTH_ENABLED_KEY);
    }
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(APPLE_HEALTH_ENABLED_EVENT));
  return true;
}

/* ── Workout activity ───────────────────────────────────────────────────────
 *
 *  The native plugin can also report a SUMMARY of the person's workouts:
 *  how many sessions, how many minutes, how often a week, the average daily
 *  active energy and when the last workout was. It is a summary — no single
 *  workout is ever copied to this device.
 *
 *  The activity level derived from it is a GENERAL SUGGESTION for a healthy
 *  adult, exactly like the manual activity levels: it is never a medical
 *  assessment, and it never replaces the manual choice. The manual choice is
 *  stored on its own and is kept whatever the derived level says.
 *
 *  Two preferences live here, and they are separate on purpose:
 *   - `isAppleHealthEnabled` — the ACTIVE ENERGY import (the daily readout).
 *   - `isAppleHealthActivityOverrideEnabled` — the ACTIVITY LEVEL derived
 *     from workouts. The manual activity keeps working when it is off. */

export const APPLE_HEALTH_WORKOUT_DAYS = 14;
export const APPLE_HEALTH_WORKOUT_SUMMARY_KEY = "bloom:apple-health-workout-summary:v1";
export const APPLE_HEALTH_WORKOUT_SUMMARY_EVENT = "mike:apple-health-workout-summary";
export const APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY = "bloom:apple-health-activity-override:v1";
export const APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT = "mike:apple-health-activity-override";

/** What the bridge could tell us about the workouts. */
export type AppleHealthWorkoutStatus = "ready" | "unavailable" | "denied" | "no_data";

export interface AppleHealthWorkoutSummary {
  /** "ready" = readable; "no_data" = nothing in the window; "denied" =
   *  access refused; "unavailable" = this device or platform cannot serve it. */
  status: AppleHealthWorkoutStatus;
  /** The window the summary covers, in days. */
  days: number;
  /** Sessions in that window. */
  workoutCount: number;
  /** Minutes in that window. */
  totalMinutes: number;
  /** Sessions a week, normalized to the window. */
  workoutsPerWeek: number;
  /** Average active energy a day, or null when the bridge reported none. */
  avgDailyActiveKcal: number | null;
  /** When the last workout started, as an ISO instant, or null. */
  lastWorkoutIso: string | null;
}

/** The scale that turns a workout summary into an activity level.
 *
 *  Three signals, each normalized to 0–1 and then weighted:
 *   - FREQUENCY (0.60): sessions a week. Six a week is the top of the
 *     scale, because that is what "a training week" looks like.
 *   - DURATION (0.25): minutes a week, normalized from the window the
 *     bridge reported (total minutes × 7 ÷ days).
 *   - ACTIVE ENERGY (0.15): the average daily active energy, capped at
 *     600 kcal a day.
 *
 *  Frequency carries the most weight because the number of sessions says
 *  most about how active someone is; the other two only refine it. The
 *  bands are deliberately wide — this is a general suggestion, and a
 *  general suggestion must not pretend to a precision it does not have. */
export const WORKOUT_ACTIVITY_SCALE = {
  workoutsPerWeekFull: 6,
  weeklyMinutesFull: 300,
  dailyActiveKcalFull: 600,
  frequencyWeight: 0.6,
  durationWeight: 0.25,
  activeKcalWeight: 0.15,
  veryActiveAt: 0.85,
  moderateAt: 0.45,
  lightAt: 0.15,
} as const;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function finiteNonNegative(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

/** A summary with nothing in it, for the states where nothing was read. */
function emptyWorkoutSummary(status: AppleHealthWorkoutStatus, days: number): AppleHealthWorkoutSummary {
  return {
    status,
    days,
    workoutCount: 0,
    totalMinutes: 0,
    workoutsPerWeek: 0,
    avgDailyActiveKcal: null,
    lastWorkoutIso: null,
  };
}

function clampWorkoutDays(days: number): number {
  if (!Number.isFinite(days)) return APPLE_HEALTH_WORKOUT_DAYS;
  return Math.min(60, Math.max(1, Math.round(days)));
}

/** Narrow whatever the bridge returned to a usable summary, or null.
 *
 *  A broken payload is never patched into a plausible one: an unknown
 *  status, a negative count or a non-number is dropped, and a payload that
 *  says nothing usable is refused outright. */
export function sanitizeAppleHealthWorkoutSummary(
  raw: unknown,
  fallbackDays: number = APPLE_HEALTH_WORKOUT_DAYS,
): AppleHealthWorkoutSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const status = r.status;
  if (status !== "ready" && status !== "unavailable" && status !== "denied" && status !== "no_data") return null;

  const days = finiteNonNegative(r.days);
  const workoutCount = finiteNonNegative(r.workoutCount);
  const totalMinutes = finiteNonNegative(r.totalMinutes);
  const workoutsPerWeek = finiteNonNegative(r.workoutsPerWeek);
  const kcal = r.avgDailyActiveKcal == null ? null : finiteNonNegative(r.avgDailyActiveKcal);
  const lastIso = typeof r.lastWorkoutIso === "string" && r.lastWorkoutIso.trim() ? r.lastWorkoutIso : null;

  return {
    status,
    days: days != null && days >= 1 ? Math.round(days) : fallbackDays,
    workoutCount: workoutCount != null ? Math.round(workoutCount) : 0,
    totalMinutes: totalMinutes != null ? totalMinutes : 0,
    workoutsPerWeek: workoutsPerWeek != null ? workoutsPerWeek : 0,
    avgDailyActiveKcal: kcal,
    lastWorkoutIso: lastIso,
  };
}

/** Read the workout summary for the last `days` days.
 *
 *  Outside native iOS this reports the platform as unavailable rather than
 *  throwing: there is nothing to read, and the UI says so. A bridge failure
 *  is NOT swallowed — it reaches the caller, which can offer a retry. */
export async function readAppleHealthWorkoutSummary(
  days: number = APPLE_HEALTH_WORKOUT_DAYS,
): Promise<AppleHealthWorkoutSummary> {
  const windowDays = clampWorkoutDays(days);
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.workoutSummary !== "function") {
    return emptyWorkoutSummary("unavailable", windowDays);
  }
  const result = await plugin.workoutSummary({ days: windowDays });
  return sanitizeAppleHealthWorkoutSummary(result, windowDays) ?? emptyWorkoutSummary("unavailable", windowDays);
}

/** The activity level a workout summary supports, or null.
 *
 *  Null whenever the summary cannot honestly support one: an unsupported
 *  platform, a refused read, no data at all, or an empty window. The
 *  function is pure — the same summary always gives the same level. */
export function deriveActivityFromWorkouts(
  summary: AppleHealthWorkoutSummary | null | undefined,
): ActivityLevel | null {
  if (!summary) return null;
  if (summary.status !== "ready") return null;

  const workouts = Number.isFinite(summary.workoutCount) ? Math.max(0, summary.workoutCount) : 0;
  const kcal =
    typeof summary.avgDailyActiveKcal === "number" &&
    Number.isFinite(summary.avgDailyActiveKcal) &&
    summary.avgDailyActiveKcal > 0
      ? summary.avgDailyActiveKcal
      : null;
  if (workouts <= 0) return null;

  const days = Number.isFinite(summary.days) && summary.days > 0 ? summary.days : 1;
  const minutes = Number.isFinite(summary.totalMinutes) ? Math.max(0, summary.totalMinutes) : 0;
  const weeklyMinutes = (minutes * 7) / days;

  const frequency = clamp01(
    (Number.isFinite(summary.workoutsPerWeek) ? Math.max(0, summary.workoutsPerWeek) : 0) /
      WORKOUT_ACTIVITY_SCALE.workoutsPerWeekFull,
  );
  const duration = clamp01(weeklyMinutes / WORKOUT_ACTIVITY_SCALE.weeklyMinutesFull);
  const energy = clamp01((kcal ?? 0) / WORKOUT_ACTIVITY_SCALE.dailyActiveKcalFull);

  const score =
    frequency * WORKOUT_ACTIVITY_SCALE.frequencyWeight +
    duration * WORKOUT_ACTIVITY_SCALE.durationWeight +
    energy * WORKOUT_ACTIVITY_SCALE.activeKcalWeight;

  if (score >= WORKOUT_ACTIVITY_SCALE.veryActiveAt) return "very-active";
  if (score >= WORKOUT_ACTIVITY_SCALE.moderateAt) return "moderate";
  if (score >= WORKOUT_ACTIVITY_SCALE.lightAt) return "light";
  return "sedentary";
}

/** Whether the workout summary drives the activity level right now. */
export function isAppleHealthActivityOverrideEnabled(): boolean {
  try {
    return window.localStorage.getItem(APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY) === "true";
  } catch {
    return false;
  }
}

/** Store (or clear) the workout override.
 *
 *  The manual activity is untouched by this: turning the override off puts
 *  the manual choice back in charge, it does not forget it. */
export function setAppleHealthActivityOverrideEnabled(enabled: boolean): boolean {
  try {
    if (enabled) {
      window.localStorage.setItem(APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY, "true");
    } else {
      window.localStorage.removeItem(APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY);
    }
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT));
  return true;
}

/** The last stored workout summary, or null when there is none. */
export function readStoredAppleHealthWorkoutSummary(): AppleHealthWorkoutSummary | null {
  try {
    const raw = window.localStorage.getItem(APPLE_HEALTH_WORKOUT_SUMMARY_KEY);
    if (!raw) return null;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    return sanitizeAppleHealthWorkoutSummary(parsed, APPLE_HEALTH_WORKOUT_DAYS);
  } catch {
    return null;
  }
}

/** Store the workout summary and tell every live instance about it.
 *
 *  Only the aggregate summary is written — never a workout, never a
 *  sample. Returns false when the write failed, so a caller never claims
 *  a summary was stored when it was not. */
export function writeStoredAppleHealthWorkoutSummary(summary: AppleHealthWorkoutSummary): boolean {
  const clean = sanitizeAppleHealthWorkoutSummary(summary, APPLE_HEALTH_WORKOUT_DAYS);
  if (!clean) return false;
  try {
    window.localStorage.setItem(APPLE_HEALTH_WORKOUT_SUMMARY_KEY, JSON.stringify(clean));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(APPLE_HEALTH_WORKOUT_SUMMARY_EVENT));
  return true;
}

/** How a workout sync ended. */
export type AppleHealthActivitySyncOutcome =
  | "synced"
  | "no_data"
  | "unavailable"
  | "denied"
  | "access_error"
  | "read_error";

export interface AppleHealthActivitySyncResult {
  outcome: AppleHealthActivitySyncOutcome;
  /** The derived level, when the summary supported one. */
  activity: ActivityLevel | null;
  /** The summary that was read, when there was one. */
  summary: AppleHealthWorkoutSummary | null;
  /** True when the summary and the opt-in were really stored. */
  persisted: boolean;
}

/** Ask for access, read the workouts, and store what they support.
 *
 *  The access request and the read happen only here, on an explicit tap.
 *
 *  The OPT-IN is recorded first and it is kept: the person asked for their
 *  Apple Health workouts to set the activity level, and that wish survives
 *  an unavailable device or an empty window. An empty or denied refresh
 *  supersedes the previous reading so manual activity takes effect again.
 *
 *  Pass `optIn: false` for a plain refresh — the numbers are read again
 *  without touching the opt-in. */
export async function syncAppleHealthWorkoutActivity(
  days: number = APPLE_HEALTH_WORKOUT_DAYS,
  options: { optIn?: boolean } = {},
): Promise<AppleHealthActivitySyncResult> {
  const optIn = options.optIn !== false;
  if (optIn && !setAppleHealthActivityOverrideEnabled(true)) {
    return { outcome: "read_error", activity: null, summary: null, persisted: false };
  }

  try {
    await requestAppleHealthAccess();
  } catch {
    return { outcome: "access_error", activity: null, summary: null, persisted: false };
  }

  let summary: AppleHealthWorkoutSummary;
  try {
    summary = await readAppleHealthWorkoutSummary(days);
  } catch {
    return { outcome: "read_error", activity: null, summary: null, persisted: false };
  }

  const activity = deriveActivityFromWorkouts(summary);
  if (!activity) {
    const outcome: AppleHealthActivitySyncOutcome =
      summary.status === "denied"
        ? "denied"
        : summary.status === "unavailable"
          ? "unavailable"
          : "no_data";
    const stored = writeStoredAppleHealthWorkoutSummary(summary);
    return { outcome, activity: null, summary, persisted: stored && isAppleHealthActivityOverrideEnabled() };
  }

  const stored = writeStoredAppleHealthWorkoutSummary(summary);
  return {
    outcome: "synced",
    activity,
    summary,
    persisted: stored && isAppleHealthActivityOverrideEnabled(),
  };
}
