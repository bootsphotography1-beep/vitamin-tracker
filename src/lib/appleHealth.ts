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
import type { Food } from "../data/foodTypes";
import { scaleFood } from "./nutrition";
import { isSupplementFoodId } from "./supplements/foods";
import type { DiaryEntry } from "./storage";
import { APPLE_HEALTH_READS_EVENT, isAppleHealthReadOn } from "./appleHealthReads";
import { msg, t } from "../i18n";

export const APPLE_HEALTH_PLUGIN_NAME = "MikeHealth";

/** Opt-in for the daily active/resting energy readout. */
export const APPLE_HEALTH_ENABLED_KEY = "bloom:apple-health-enabled:v1";
export const APPLE_HEALTH_ENABLED_EVENT = "mike:apple-health-enabled";

/** Set once the native permission sheet has been asked for the current set of
 *  read types (heart rate included). Connections made before heart rate was
 *  requested lack it, so the Sleep page asks once more. */
export const APPLE_HEALTH_SLEEP_HR_ASKED_KEY = "bloom:apple-health-sleep-hr-asked:v1";

/** Set once the permission sheet has been shown with blood glucose on its list.
 *  Connections made before glucose was requested ask once more, from the
 *  Glucose card. */
export const APPLE_HEALTH_GLUCOSE_ASKED_KEY = "bloom:apple-health-glucose-asked:v1";

/** Opt-in for mirroring logged meals to Apple Health dietary samples. */
export const APPLE_HEALTH_MEAL_WRITE_KEY = "bloom:apple-health-meal-write:v1";
export const APPLE_HEALTH_MEAL_WRITE_EVENT = "mike:apple-health-meal-write";
export const APPLE_HEALTH_MEAL_SYNC_VERSIONS_KEY = "bloom:apple-health-meal-sync-versions:v1";
export const APPLE_HEALTH_WRITE_ERROR_EVENT = "mike:apple-health-write-error";

export interface MikeHealthAvailability {
  available: boolean;
}

export interface MikeHealthActiveEnergy {
  /** The local-day total in kcal, or null when the day has no samples. */
  kilocalories: number | null;
}

export interface MikeHealthDailyEnergy {
  activeKcal: number | null;
  restingKcal: number | null;
  totalKcal: number | null;
}

export interface MikeHealthFoodEntryPayload {
  syncIdentifier: string;
  syncVersion: number;
  foodName: string;
  timestampIso: string;
  kilocalories?: number;
  proteinGrams?: number;
  carbsGrams?: number;
  fatGrams?: number;
}

export interface MikeHealthWaterPayload {
  syncIdentifier: string;
  syncVersion: number;
  milliliters: number;
  timestampIso: string;
}

export interface MikeHealthWaterSaveResult {
  saved: boolean;
  /** "ok" on a write, "denied" / "notDetermined" when sharing is not authorized. */
  status?: string;
  syncIdentifier?: string;
  syncVersion?: number;
}

export interface MikeHealthPlugin {
  availability(): Promise<MikeHealthAvailability>;
  requestAccess(): Promise<unknown>;
  activeEnergy(options: { date: string }): Promise<MikeHealthActiveEnergy>;
  restingEnergy?(options: { date: string }): Promise<MikeHealthActiveEnergy>;
  /** Present only in a build whose native plugin reports the workouts. */
  workoutSummary?(options: { days: number }): Promise<unknown>;
  recentWorkouts?(options: { includeEnergy: boolean }): Promise<unknown>;
  latestHeight?(): Promise<{ cm?: number | null; recordedAtIso?: string } | null | undefined>;
  bodyWeightHistory?(options: { days: number }): Promise<{
    samples?: Array<{ date?: unknown; kg?: unknown; recordedAtIso?: unknown }>;
  }>;
  sleepDuration?(options: { date: string }): Promise<{ minutes?: unknown }>;
  /** Present only in a native build that reports HealthKit sleep stages. */
  sleepStages?(options: { date: string }): Promise<unknown>;
  /** Present only in a native build that reads HealthKit heart rate for the sleep window. */
  sleepHeartRate?(options: { date: string }): Promise<unknown>;
  /** Present only in a native build that reads HealthKit blood glucose. */
  bloodGlucoseSamples?(options: { startIso: string; endIso: string }): Promise<unknown>;
  bloodGlucoseDaily?(options: { days: number }): Promise<unknown>;
  saveFoodEntry?(options: MikeHealthFoodEntryPayload): Promise<{
    saved: boolean;
    syncIdentifier: string;
    syncVersion: number;
  }>;
  deleteFoodEntry?(options: { syncIdentifier: string }): Promise<{ deleted: boolean }>;
  /** Present only in a native build that can ask for dietary-water share access. */
  requestWaterAccess?(): Promise<unknown>;
  /** Present only in a native build that writes dietary water samples. */
  saveWater?(options: MikeHealthWaterPayload): Promise<MikeHealthWaterSaveResult>;
  deleteWater?(options: { syncIdentifier: string }): Promise<{ deleted: boolean }>;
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
export function nativePlugin(): MikeHealthPlugin | null {
  const plugin = registeredPlugin();
  if (!plugin) return null;
  const platform = platformId();
  if (platform === "android" || platform === "web") return null;
  return plugin;
}

export function supportsRecentWorkouts(): boolean {
  return typeof nativePlugin()?.recentWorkouts === "function";
}

/* ── Shared passive reads ──────────────────────────────────────────────────
 *
 *  A screen that reopens, or the app returning to the foreground, must not ask
 *  the bridge the same question several components just asked: every read
 *  wakes HealthKit. A read that passes `{ passive: true }` therefore shares
 *  one in-flight read between concurrent callers and reuses a result that
 *  succeeded within APPLE_HEALTH_READ_CACHE_MS instead of asking again.
 *
 *  Every other read asks the bridge exactly as before — an explicit action
 *  (Connect, Sync now, a retry) never being answered from the share — and an
 *  explicit action or an enable/prefs change clears the shared results, so
 *  nothing stale is shown after one. The cache is memory only, keyed by the
 *  plugin object (a test that swaps in a fresh mock starts clean), and never
 *  written to storage. */

/** How long a passive refresh reuses a succeeded read before asking again. */
export const APPLE_HEALTH_READ_CACHE_MS = 60_000;

export interface AppleHealthReadOptions {
  /** A passive refresh (a screen opening, the app returning to the foreground):
   *  share one in-flight read between concurrent callers and reuse a result
   *  that succeeded within APPLE_HEALTH_READ_CACHE_MS. Omitted: the read asks
   *  the bridge, exactly as always. Explicit user actions never pass this. */
  passive?: boolean;
}

interface ReadCacheEntry {
  at: number;
  promise: Promise<unknown>;
  settled: boolean;
}

/** The share for the plugin object in use; swapping the plugin (a test's fresh
 *  mock) starts a clean share. */
let cachePlugin: object | null = null;
let cacheMap: Map<string, ReadCacheEntry> | null = null;
let prefsListenerInstalled = false;

/** Forget every shared read result (an explicit action or a prefs change). */
export function clearAppleHealthReadCache(): void {
  cacheMap?.clear();
}

function cacheFor(plugin: object): Map<string, ReadCacheEntry> {
  if (cachePlugin !== plugin || !cacheMap) {
    cachePlugin = plugin;
    cacheMap = new Map();
  }
  if (!prefsListenerInstalled && typeof window !== "undefined") {
    prefsListenerInstalled = true;
    // An enable or a read-prefs change is an explicit act: nothing shared
    // from before it may be served after it.
    window.addEventListener(APPLE_HEALTH_ENABLED_EVENT, clearAppleHealthReadCache);
    window.addEventListener(APPLE_HEALTH_READS_EVENT, clearAppleHealthReadCache);
  }
  return cacheMap;
}

/**
 * One bridge read, shared as described above. Non-passive reads always ask and
 * publish their result for later passive reads; passive reads consult the
 * share first. A failed read is never kept.
 */
function sharedRead<T>(
  plugin: object,
  key: string,
  read: () => Promise<T>,
  options?: AppleHealthReadOptions,
): Promise<T> {
  const cache = cacheFor(plugin);
  const existing = cache.get(key);
  if (options?.passive === true && existing) {
    if (!existing.settled) return existing.promise as Promise<T>;
    if (Date.now() - existing.at < APPLE_HEALTH_READ_CACHE_MS) return existing.promise as Promise<T>;
    cache.delete(key);
  }
  const promise = read().then(
    (value) => {
      // Only while this is still the current read: one that started before the
      // share was cleared must not put its older answer back.
      if (cache.get(key)?.promise === promise) cache.set(key, { at: Date.now(), promise, settled: true });
      return value;
    },
    (error: unknown) => {
      if (cache.get(key)?.promise === promise) cache.delete(key);
      throw error;
    },
  );
  cache.set(key, { at: Date.now(), promise, settled: false });
  return promise;
}

/** Read only after connection. This is independent of the nutrition activity override.
 *  Pass `{ passive: true }` for a refresh (a screen reopening, the app returning)
 *  that may share a read another component just made. */
export async function readRecentWorkouts(options?: AppleHealthReadOptions): Promise<unknown> {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("workouts")) return null;
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.recentWorkouts !== "function") return undefined;
  return sharedRead(plugin, "workouts", () => plugin.recentWorkouts!({ includeEnergy: isAppleHealthReadOn("activeEnergy") }), options);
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

/** Ask for read/write access to Apple Health (active energy, resting energy, workouts, body weight, sleep, heart rate, and optional meal nutrition).
 *
 *  A no-op outside native iOS. Inside the app, a permission error is
 *  deliberately NOT caught: the screen needs it to show the request-error
 *  state with help and retry. */
export async function requestAppleHealthAccess(): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin) return;
  await plugin.requestAccess();
  markSleepHeartRateAccessAsked();
  markGlucoseAccessAsked();
}

/** Whether the permission sheet has been shown with heart rate on its list. */
export function hasAskedSleepHeartRateAccess(): boolean {
  try {
    return window.localStorage.getItem(APPLE_HEALTH_SLEEP_HR_ASKED_KEY) === "true";
  } catch {
    return false;
  }
}

function markSleepHeartRateAccessAsked(): void {
  try {
    window.localStorage.setItem(APPLE_HEALTH_SLEEP_HR_ASKED_KEY, "true");
  } catch {
    /* storage unavailable: the ask repeats next launch at worst */
  }
}

let sleepHeartRateAsk: Promise<void> | null = null;

/** Once per install, for a person who connected Apple Health before heart rate
 *  was requested: show the permission sheet again so the Sleep page can read it.
 *
 *  The flag is written BEFORE the request, so a failure, a dismissed sheet or a
 *  quick close and reopen never loops, and concurrent callers share one pending
 *  ask. Resolves immediately when not connected, outside native iOS, or already
 *  asked. Never rejects. */
export function ensureSleepHeartRateAccess(): Promise<void> {
  if (sleepHeartRateAsk) return sleepHeartRateAsk;
  if (!isAppleHealthEnabled() || hasAskedSleepHeartRateAccess() || !nativePlugin()) return Promise.resolve();
  markSleepHeartRateAccessAsked();
  const pending = requestAppleHealthAccess()
    .catch(() => undefined)
    .finally(() => {
      sleepHeartRateAsk = null;
    });
  sleepHeartRateAsk = pending;
  return pending;
}

async function readEnergySample(
  date: string,
  kind: "active" | "resting",
  reader: (plugin: MikeHealthPlugin, day: string) => Promise<MikeHealthActiveEnergy> | undefined,
  options?: AppleHealthReadOptions,
): Promise<number | null> {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("activeEnergy")) return null;
  const plugin = nativePlugin();
  if (!plugin) return null;
  if (!isLocalDayKey(date)) return null;
  const result = await sharedRead(
    plugin,
    `energy:${kind}:${date}`,
    () => reader(plugin, date) ?? Promise.resolve(null),
    options,
  );
  if (result == null) return null;
  const kilocalories = result.kilocalories;
  if (typeof kilocalories !== "number" || !Number.isFinite(kilocalories) || kilocalories < 0) return null;
  return kilocalories;
}

/** The active energy burned on a local day, in kcal.
 *
 *  Null when the connection was never enabled (the read only happens on
 *  opt-in), when the platform cannot serve it, when the date is not a
 *  local-day key, or when the day simply has no samples. Nothing is
 *  cached: two reads are two questions to the bridge, unless the caller
 *  passes `{ passive: true }` for a refresh that may share one. */
export async function readAppleHealthActiveEnergy(date: string, options?: AppleHealthReadOptions): Promise<number | null> {
  return readEnergySample(date, "active", (plugin, day) => plugin.activeEnergy({ date: day }), options);
}

/** The resting (basal) energy burned on a local day, in kcal.
 *
 *  Null when opt-in is off, outside native iOS, for an invalid date, when
 *  `plugin.restingEnergy` is absent on an older native build, or when the
 *  day has no samples. */
export async function readAppleHealthRestingEnergy(date: string, options?: AppleHealthReadOptions): Promise<number | null> {
  return readEnergySample(
    date,
    "resting",
    (plugin, day) => (typeof plugin.restingEnergy === "function" ? plugin.restingEnergy({ date: day }) : undefined),
    options,
  );
}

/** Active, resting, and combined calories out for a local day.
 *
 *  `totalKcal` is `active + resting` when both exist, the available value
 *  when only one exists, or `null` when neither exists (never invents 0). */
export async function readAppleHealthDailyEnergy(date: string, options?: AppleHealthReadOptions): Promise<MikeHealthDailyEnergy> {
  const [activeResult, restingResult] = await Promise.allSettled([
    readAppleHealthActiveEnergy(date, options),
    readAppleHealthRestingEnergy(date, options),
  ]);

  if (
    activeResult.status === "rejected" &&
    (restingResult.status === "rejected" || restingResult.value == null)
  ) {
    throw activeResult.reason;
  }

  const activeKcal = activeResult.status === "fulfilled" ? activeResult.value : null;
  const restingKcal = restingResult.status === "fulfilled" ? restingResult.value : null;
  const totalKcal =
    activeKcal != null && restingKcal != null
      ? activeKcal + restingKcal
      : (activeKcal ?? restingKcal ?? null);

  return { activeKcal, restingKcal, totalKcal };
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
  // An explicit act: nothing read before it may be served after it.
  clearAppleHealthReadCache();
  window.dispatchEvent(new Event(APPLE_HEALTH_ENABLED_EVENT));
  return true;
}

/** What a tap on a "Connect Apple Health" row ended in. */
export type AppleHealthConnectOutcome = "connected" | "unavailable" | "request_failed" | "not_saved";

/** The one-tap connection used by Trends and Today: check the platform, show
 *  the Health permission sheet, then store the preference (which fires
 *  `APPLE_HEALTH_ENABLED_EVENT`, so open screens re-read).
 *
 *  Never throws. A rejected request (for example a build whose signature
 *  lacks the HealthKit entitlement) is reported, never swallowed, so the
 *  screen can say the connection did not happen. */
export async function connectAppleHealth(): Promise<AppleHealthConnectOutcome> {
  clearAppleHealthReadCache();
  if (!(await isAppleHealthAvailable())) return "unavailable";
  try {
    await requestAppleHealthAccess();
  } catch {
    return "request_failed";
  }
  return setAppleHealthEnabled(true) ? "connected" : "not_saved";
}

/** The error line for an outcome that did not connect; null for "connected". */
export function appleHealthConnectErrorMessage(outcome: AppleHealthConnectOutcome): string | null {
  switch (outcome) {
    case "connected":
      return null;
    case "unavailable":
      return t("Apple Health isn’t available on iPhone.");
    case "request_failed":
      return t("Mike couldn’t request access. Review Health access for Mike in Apple Health, then try again.");
    case "not_saved":
      return t("Mike couldn’t update the Apple Health connection. Nothing was changed — try again.");
  }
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

/** The activity level the daily active energy alone supports.
 *
 *  Apple Health records active energy from everyday movement as well as
 *  workouts, so a person who never logs a workout still has a reading.
 *  The bands are deliberately wide, like the workout scale: a quiet day
 *  with a phone in the pocket sits well under 250 kcal, a brisk daily walk
 *  or a busy job on your feet clears it, and 750 kcal a day is a training
 *  load. */
export const ACTIVE_ENERGY_ACTIVITY_BANDS = {
  lightAt: 250,
  moderateAt: 450,
  veryActiveAt: 750,
} as const;

const ACTIVITY_ORDER: readonly ActivityLevel[] = ["sedentary", "light", "moderate", "very-active"];

function activityFromActiveEnergy(kcal: number): ActivityLevel {
  if (kcal >= ACTIVE_ENERGY_ACTIVITY_BANDS.veryActiveAt) return "very-active";
  if (kcal >= ACTIVE_ENERGY_ACTIVITY_BANDS.moderateAt) return "moderate";
  if (kcal >= ACTIVE_ENERGY_ACTIVITY_BANDS.lightAt) return "light";
  return "sedentary";
}

function higherActivity(a: ActivityLevel, b: ActivityLevel | null): ActivityLevel {
  if (!b) return a;
  return ACTIVITY_ORDER.indexOf(b) > ACTIVITY_ORDER.indexOf(a) ? b : a;
}

/** The activity level an Apple Health summary supports, or null.
 *
 *  Once the person syncs Apple Health, Apple Health decides the level:
 *  the workout score and the daily active energy each suggest one, and the
 *  higher of the two wins, so a person who moves a lot without logging
 *  workouts is not marked down. With no workouts, the active energy
 *  decides on its own.
 *
 *  Null whenever the summary cannot honestly support one: an unsupported
 *  platform, a refused read, or a window with neither workouts nor active
 *  energy. The function is pure — the same summary always gives the same
 *  level. */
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
  const energyLevel = kcal != null ? activityFromActiveEnergy(kcal) : null;
  if (workouts <= 0) return energyLevel;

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

  const workoutLevel: ActivityLevel =
    score >= WORKOUT_ACTIVITY_SCALE.veryActiveAt
      ? "very-active"
      : score >= WORKOUT_ACTIVITY_SCALE.moderateAt
        ? "moderate"
        : score >= WORKOUT_ACTIVITY_SCALE.lightAt
          ? "light"
          : "sedentary";
  return higherActivity(workoutLevel, energyLevel);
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
  // A new summary supersedes anything read before it.
  clearAppleHealthReadCache();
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
  // An explicit sync: nothing read before it may be served after it.
  clearAppleHealthReadCache();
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

/** How long a quiet refresh waits before reading Apple Health again. */
export const APPLE_HEALTH_ACTIVITY_REFRESH_MS = 6 * 60 * 60 * 1000;

let lastQuietActivityRefresh = 0;
let quietActivityRefresh: Promise<boolean> | null = null;

/** Keep the Apple Health activity level current without asking anything.
 *
 *  Runs only for a person who already opted in, only inside the native
 *  app, and at most once every six hours. It READS the workout summary and
 *  never requests access, so no Health sheet can appear on launch. An
 *  "unavailable" read (a bridge hiccup) keeps the last good summary; every
 *  other read replaces it, exactly as a tap on Refresh would.
 *
 *  Resolves true when a new summary was stored. */
export function refreshAppleHealthActivityIfDue(now: number = Date.now()): Promise<boolean> {
  if (quietActivityRefresh) return quietActivityRefresh;
  if (!isAppleHealthActivityOverrideEnabled()) return Promise.resolve(false);
  if (!nativePlugin()) return Promise.resolve(false);
  if (lastQuietActivityRefresh && now - lastQuietActivityRefresh < APPLE_HEALTH_ACTIVITY_REFRESH_MS) {
    return Promise.resolve(false);
  }
  lastQuietActivityRefresh = now;
  quietActivityRefresh = (async () => {
    try {
      const summary = await readAppleHealthWorkoutSummary(APPLE_HEALTH_WORKOUT_DAYS);
      if (summary.status === "unavailable") return false;
      return writeStoredAppleHealthWorkoutSummary(summary);
    } catch {
      return false;
    } finally {
      quietActivityRefresh = null;
    }
  })();
  return quietActivityRefresh;
}

/** Test hook: forget when the last quiet refresh ran. */
export function resetAppleHealthActivityRefreshForTests(): void {
  lastQuietActivityRefresh = 0;
  quietActivityRefresh = null;
}

/* ── Meal nutrition write sync ──────────────────────────────────────────────
 *
 *  Opt-in (OFF by default): mirrors real diary adds, edits, and deletes to
 *  Apple Health dietary samples via `MikeHealth.saveFoodEntry` /
 *  `MikeHealth.deleteFoodEntry`.
 *
 *  Honesty rules:
 *   - Unknown nutrients are OMITTED from the payload (never coerced to 0).
 *   - Known 0 (e.g. black coffee / water) is preserved when finite >= 0.
 *   - If all four nutrients are unknown, no write is sent (and a previously
 *     synced entry whose nutrients became unknown is deleted instead).
 *   - Sync failures never throw or block in-app diary saves; they surface
 *     quietly via `getLastAppleHealthWriteError()`. */

/** Keyed by meal id; an added meal has no default time and uses the snacks one. */
const MEAL_DEFAULT_TIMES: Record<string, { hour: number; minute: number }> = {
  breakfast: { hour: 8, minute: 0 },
  lunch: { hour: 12, minute: 30 },
  snacks: { hour: 15, minute: 30 },
  dinner: { hour: 19, minute: 0 },
};

const MEAL_WRITE_ERROR_MESSAGE = msg(
  "Mike couldn’t save a meal to Apple Health. Check Health access for Mike in Settings.",
);
const MEAL_DELETE_ERROR_MESSAGE = msg(
  "Mike couldn’t remove a deleted meal from Apple Health. Check Health access for Mike in Settings.",
);

const memorySyncVersions = new Map<string, number>();
let lastWriteError: string | null = null;

function dispatchHealthEvent(name: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(name));
}

function setLastWriteError(message: string | null): void {
  if (lastWriteError === message) return;
  lastWriteError = message;
  dispatchHealthEvent(APPLE_HEALTH_WRITE_ERROR_EVENT);
}

/** Last quiet write failure from background meal sync, if any. */
export function getLastAppleHealthWriteError(): string | null {
  return lastWriteError;
}

/** Clear the recorded quiet meal-write error. */
export function clearAppleHealthWriteError(): void {
  setLastWriteError(null);
}

/** Whether the person opted in to saving logged meals to Apple Health (default false). */
export function isAppleHealthMealWriteEnabled(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(APPLE_HEALTH_MEAL_WRITE_KEY) === "true";
  } catch {
    return false;
  }
}

/** Store the person's opt-in for saving logged meals to Apple Health. */
export function setAppleHealthMealWriteEnabled(enabled: boolean): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (enabled) {
      window.localStorage.setItem(APPLE_HEALTH_MEAL_WRITE_KEY, "true");
    } else {
      window.localStorage.removeItem(APPLE_HEALTH_MEAL_WRITE_KEY);
    }
  } catch {
    return false;
  }
  if (!enabled) setLastWriteError(null);
  dispatchHealthEvent(APPLE_HEALTH_MEAL_WRITE_EVENT);
  return true;
}

/** Stable HealthKit sync identifier for a diary entry. */
export function appleHealthSyncIdentifier(entryId: string): string {
  return `mike-diary-${entryId}`;
}

function readSyncVersionMap(): { map: Record<string, number>; persistent: boolean } {
  try {
    if (typeof window === "undefined") return { map: {}, persistent: false };
    const raw = window.localStorage.getItem(APPLE_HEALTH_MEAL_SYNC_VERSIONS_KEY);
    if (!raw) return { map: {}, persistent: true };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { map: {}, persistent: true };
    }
    const clean: Record<string, number> = {};
    for (const [id, ver] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof ver === "number" && Number.isInteger(ver) && ver >= 1) {
        clean[id] = ver;
      }
    }
    return { map: clean, persistent: true };
  } catch {
    return { map: Object.fromEntries(memorySyncVersions.entries()), persistent: false };
  }
}

/** Current stored syncVersion for an entry, or 0 if never synced. */
export function getAppleHealthSyncVersion(entryId: string): number {
  const { map } = readSyncVersionMap();
  return map[entryId] ?? 0;
}

/** Allocate and persist the next strictly increasing syncVersion (1, 2, 3...) for an entry. */
export function allocateAppleHealthSyncVersion(entryId: string): number {
  const { map, persistent } = readSyncVersionMap();
  const next = (map[entryId] ?? 0) + 1;
  map[entryId] = next;
  if (persistent && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(APPLE_HEALTH_MEAL_SYNC_VERSIONS_KEY, JSON.stringify(map));
      return next;
    } catch {
      // Fall back to memory map for this session if storage quota/write fails.
    }
  }
  memorySyncVersions.set(entryId, next);
  return next;
}

function localDayKeyOf(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** ISO-8601 sample timestamp for a diary entry's date + meal time.
 *
 *  If `entry.addedAt` falls on the same local calendar day as `entry.date`,
 *  preserves `new Date(entry.addedAt).toISOString()` so Today's entries stay
 *  <= now and display immediately in Apple Health. Otherwise combines
 *  `entry.date` with the meal slot's default local time. */
export function mealSampleTimestampIso(entry: Pick<DiaryEntry, "date" | "meal" | "addedAt">): string {
  const addedValid = typeof entry.addedAt === "number" && Number.isFinite(entry.addedAt);
  const addedDate = addedValid ? new Date(entry.addedAt) : null;
  const hasValidAddedDate = addedDate !== null && !Number.isNaN(addedDate.getTime());

  if (hasValidAddedDate && isLocalDayKey(entry.date) && localDayKeyOf(addedDate) === entry.date) {
    return addedDate.toISOString();
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.date);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const slot = MEAL_DEFAULT_TIMES[entry.meal] ?? MEAL_DEFAULT_TIMES.snacks;
    const localMealDate = new Date(year, month - 1, day, slot.hour, slot.minute, 0, 0);
    if (!Number.isNaN(localMealDate.getTime())) {
      return localMealDate.toISOString();
    }
  }

  if (hasValidAddedDate) return addedDate.toISOString();
  return new Date().toISOString();
}

function validNutrientAmount(value: number | null | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return value;
}

/** Build a HealthKit dietary payload for one diary entry, or null when all four nutrients are unknown. */
export function buildAppleHealthFoodPayload(
  entry: Pick<DiaryEntry, "id" | "date" | "meal" | "grams" | "name" | "addedAt"> & { foodId?: string },
  food: Pick<Food, "name" | "per100g"> | undefined,
  syncVersion: number,
): MikeHealthFoodEntryPayload | null {
  if (!food) return null;
  if (!Number.isFinite(syncVersion) || syncVersion < 1) return null;

  const scaled = scaleFood(food, entry.grams);
  const kilocalories = validNutrientAmount(scaled.energy);
  const proteinGrams = validNutrientAmount(scaled.protein);
  const carbsGrams = validNutrientAmount(scaled.carbohydrates);
  const fatGrams = validNutrientAmount(scaled.totalFat);

  if (
    kilocalories === undefined &&
    proteinGrams === undefined &&
    carbsGrams === undefined &&
    fatGrams === undefined
  ) {
    return null;
  }
  // A logged supplement with no energy or macros (vitamin D, magnesium) is not a meal: writing it would put a
  // 0 kcal food sample in Health. Fish oil and the like still write their energy and fat.
  if (isSupplementFoodId(entry.foodId) && !kilocalories && !proteinGrams && !carbsGrams && !fatGrams) {
    return null;
  }

  const foodName = (entry.name || food.name || "Meal").trim() || "Meal";
  const payload: MikeHealthFoodEntryPayload = {
    syncIdentifier: appleHealthSyncIdentifier(entry.id),
    syncVersion: Math.floor(syncVersion),
    foodName,
    timestampIso: mealSampleTimestampIso(entry),
  };

  if (kilocalories !== undefined) payload.kilocalories = kilocalories;
  if (proteinGrams !== undefined) payload.proteinGrams = proteinGrams;
  if (carbsGrams !== undefined) payload.carbsGrams = carbsGrams;
  if (fatGrams !== undefined) payload.fatGrams = fatGrams;

  return payload;
}

export interface AppleHealthMealWriteResult {
  saved: boolean;
  skipped?: boolean;
  syncIdentifier?: string;
  syncVersion?: number;
  error?: string;
}

export interface AppleHealthMealDeleteResult {
  deleted: boolean;
  skipped?: boolean;
  error?: string;
}

/** Mirror a diary entry add/edit to Apple Health when meal writing is enabled. Never throws. */
export async function writeAppleHealthMealEntry(
  entry: DiaryEntry,
  food: Food | undefined,
): Promise<AppleHealthMealWriteResult> {
  if (!isAppleHealthMealWriteEnabled()) return { saved: false, skipped: true };
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.saveFoodEntry !== "function") {
    return { saved: false, skipped: true };
  }

  if (!buildAppleHealthFoodPayload(entry, food, 1)) {
    if (getAppleHealthSyncVersion(entry.id) > 0) {
      await deleteAppleHealthMealEntry(entry.id);
    }
    return { saved: false, skipped: true };
  }

  const syncVersion = allocateAppleHealthSyncVersion(entry.id);
  const payload = buildAppleHealthFoodPayload(entry, food, syncVersion);
  if (!payload) return { saved: false, skipped: true };

  try {
    const result = await plugin.saveFoodEntry(payload);
    if (result && result.saved === false) {
      setLastWriteError(t(MEAL_WRITE_ERROR_MESSAGE));
      return {
        saved: false,
        syncIdentifier: payload.syncIdentifier,
        syncVersion,
        error: MEAL_WRITE_ERROR_MESSAGE,
      };
    }
    setLastWriteError(null);
    return {
      saved: true,
      syncIdentifier: result?.syncIdentifier ?? payload.syncIdentifier,
      syncVersion: result?.syncVersion ?? syncVersion,
    };
  } catch {
    setLastWriteError(t(MEAL_WRITE_ERROR_MESSAGE));
    return {
      saved: false,
      syncIdentifier: payload.syncIdentifier,
      syncVersion,
      error: MEAL_WRITE_ERROR_MESSAGE,
    };
  }
}

/** Remove a deleted diary entry from Apple Health when meal writing is enabled. Never throws. */
export async function deleteAppleHealthMealEntry(entryId: string): Promise<AppleHealthMealDeleteResult> {
  if (!isAppleHealthMealWriteEnabled()) return { deleted: false, skipped: true };
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.deleteFoodEntry !== "function") {
    return { deleted: false, skipped: true };
  }

  const syncIdentifier = appleHealthSyncIdentifier(entryId);
  try {
    const result = await plugin.deleteFoodEntry({ syncIdentifier });
    setLastWriteError(null);
    return { deleted: Boolean(result?.deleted) };
  } catch {
    setLastWriteError(t(MEAL_DELETE_ERROR_MESSAGE));
    return { deleted: false, error: MEAL_DELETE_ERROR_MESSAGE };
  }
}

export interface AppleHealthWeightSample {
  date: string;
  kg: number;
  recordedAtIso: string;
}

/** Read body mass history from Apple Health over the last `days` (default 30).
 *  Returns [] cleanly outside native iOS or when no data / unsupported. */
export async function readAppleHealthWeightHistory(days = 30, options?: AppleHealthReadOptions): Promise<AppleHealthWeightSample[]> {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("weight")) return [];
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.bodyWeightHistory !== "function") return [];
  try {
    const raw = await sharedRead(plugin, `weight:${days}`, () => plugin.bodyWeightHistory!({ days }), options);
    const list = Array.isArray(raw?.samples) ? raw.samples : [];
    const out: AppleHealthWeightSample[] = [];
    for (const item of list) {
      if (
        item &&
        typeof item.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
        typeof item.kg === "number" &&
        Number.isFinite(item.kg) &&
        item.kg > 15
      ) {
        out.push({
          date: item.date,
          kg: item.kg,
          recordedAtIso:
            typeof item.recordedAtIso === "string" && item.recordedAtIso
              ? item.recordedAtIso
              : `${item.date}T12:00:00.000Z`,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** The latest height in Apple Health, in centimetres, or null outside native iOS, with the Height read off,
 *  or when there is no plausible sample. Used only to fill in a height the person has not typed. */
export async function readAppleHealthHeight(options?: AppleHealthReadOptions): Promise<{ cm: number; recordedAtIso: string | null } | null> {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("height")) return null;
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.latestHeight !== "function") return null;
  try {
    const raw = await sharedRead(plugin, "height", () => plugin.latestHeight!(), options);
    const cm = raw?.cm;
    if (typeof cm !== "number" || !Number.isFinite(cm) || cm < 50 || cm > 272) return null;
    return { cm, recordedAtIso: typeof raw?.recordedAtIso === "string" ? raw.recordedAtIso : null };
  } catch {
    return null;
  }
}

/** Read overnight asleep minutes from Apple Health for `date` (18:00 prior day -> 14:00).
 *  Returns null outside iOS or when no asleep samples exist. */
export async function readAppleHealthSleep(date: string, options?: AppleHealthReadOptions): Promise<number | null> {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("sleep")) return null;
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.sleepDuration !== "function") return null;
  try {
    const raw = await sharedRead(plugin, `sleep:${date}`, () => plugin.sleepDuration!({ date }), options);
    const mins = raw?.minutes;
    return typeof mins === "number" && Number.isFinite(mins) && mins > 0 ? Math.round(mins) : null;
  } catch {
    return null;
  }
}

/* ── Sleep stages ───────────────────────────────────────────────────────────
 *
 *  `sleepStages` returns the raw HealthKit `sleepAnalysis` category samples
 *  (Awake, REM, Core, Deep and the unstaged "asleep" value) for the same
 *  overnight window as `readAppleHealthSleep`, clipped to it. Nothing is
 *  invented here: a missing method (an older native build), an unreadable
 *  payload or a bridge error reads as "unavailable", an empty night as
 *  "no_data". The overlap rule and the totals live in `bodyMetrics`. */

export type AppleHealthSleepStage = "awake" | "rem" | "core" | "deep" | "unspecified";

export interface AppleHealthSleepSegment {
  stage: AppleHealthSleepStage;
  startMs: number;
  endMs: number;
}

export type AppleHealthSleepStagesStatus = "ready" | "no_data" | "unavailable";

export interface AppleHealthSleepStages {
  status: AppleHealthSleepStagesStatus;
  segments: AppleHealthSleepSegment[];
  /** Apple Health's "In Bed" records for the night, as they are. Absent when it has none, or on a native build
   *  that does not send them. */
  inBed?: { startMs: number; endMs: number }[];
}

const SLEEP_STAGE_IDS: ReadonlySet<string> = new Set(["awake", "rem", "core", "deep", "unspecified"]);

/** Narrow a bridge payload to usable segments; anything unreadable is dropped. */
export function sanitizeAppleHealthSleepStages(raw: unknown): AppleHealthSleepStages {
  if (!raw || typeof raw !== "object") return { status: "unavailable", segments: [] };
  const r = raw as Record<string, unknown>;
  if (r.status === "unavailable") return { status: "unavailable", segments: [] };
  const list = Array.isArray(r.segments) ? r.segments : [];
  const segments: AppleHealthSleepSegment[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const seg = item as Record<string, unknown>;
    if (typeof seg.stage !== "string" || !SLEEP_STAGE_IDS.has(seg.stage)) continue;
    if (typeof seg.startIso !== "string" || typeof seg.endIso !== "string") continue;
    const startMs = Date.parse(seg.startIso);
    const endMs = Date.parse(seg.endIso);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    segments.push({ stage: seg.stage as AppleHealthSleepStage, startMs, endMs });
  }
  segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const inBed: { startMs: number; endMs: number }[] = [];
  for (const item of Array.isArray(r.inBed) ? r.inBed : []) {
    if (!item || typeof item.startIso !== "string" || typeof item.endIso !== "string") continue;
    const startMs = Date.parse(item.startIso);
    const endMs = Date.parse(item.endIso);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) inBed.push({ startMs, endMs });
  }
  inBed.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return { status: segments.length > 0 ? "ready" : "no_data", segments, ...(inBed.length ? { inBed } : {}) };
}

/** The sleep stage segments for the night that ends on `date`.
 *
 *  "unavailable" outside native iOS, before opt-in, on a native build
 *  without `sleepStages`, for a date that is not a local-day key, and when
 *  the bridge fails. Never throws. */
export async function readAppleHealthSleepStages(date: string, options?: AppleHealthReadOptions): Promise<AppleHealthSleepStages> {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("sleep") || !isLocalDayKey(date)) return { status: "unavailable", segments: [] };
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.sleepStages !== "function") return { status: "unavailable", segments: [] };
  try {
    const raw = await sharedRead(plugin, `sleep-stages:${date}`, () => plugin.sleepStages!({ date }), options);
    return sanitizeAppleHealthSleepStages(raw);
  } catch {
    return { status: "unavailable", segments: [] };
  }
}

/* ── Heart rate during sleep ────────────────────────────────────────────────
 *
 *  `sleepHeartRate` returns the raw HealthKit `heartRate` samples for the SAME
 *  window `sleepStages` uses (18:00 the evening before `date` to 14:00 on
 *  `date`, local time), so the bpm line can sit over the hypnogram. Samples
 *  are not averaged or interpolated: gaps stay gaps. The caller clips to the
 *  asleep span. Status words:
 *    ok          at least one usable sample
 *    empty       readable, no samples (HealthKit also reports "not allowed to
 *                read" this way, so the UI must not claim a cause)
 *    denied      HealthKit refused the query outright
 *    unavailable outside native iOS, before opt-in, on a native build without
 *                `sleepHeartRate`, for a non-day key, or when the bridge fails */

export type AppleHealthSleepHeartRateStatus = "ok" | "unavailable" | "denied" | "empty";

export interface AppleHealthSleepHeartRateSample {
  /** Sample instant, epoch milliseconds. */
  tMs: number;
  bpm: number;
}

export interface AppleHealthSleepHeartRate {
  status: AppleHealthSleepHeartRateStatus;
  /** Ascending by time, finite positive bpm only. */
  samples: AppleHealthSleepHeartRateSample[];
  /** The night's resting heart rate when HealthKit has one. */
  restingBpm?: number;
}

/** A plausible human heart rate; anything outside is a bad sample, not data. */
const SLEEP_HEART_RATE_MAX_BPM = 300;

/** Narrow a bridge payload to usable samples; anything unreadable is dropped. */
export function sanitizeAppleHealthSleepHeartRate(raw: unknown): AppleHealthSleepHeartRate {
  if (!raw || typeof raw !== "object") return { status: "unavailable", samples: [] };
  const r = raw as Record<string, unknown>;
  if (r.status === "unavailable") return { status: "unavailable", samples: [] };
  if (r.status === "denied") return { status: "denied", samples: [] };
  const list = Array.isArray(r.samples) ? r.samples : [];
  const samples: AppleHealthSleepHeartRateSample[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.t !== "string" || typeof s.bpm !== "number") continue;
    const tMs = Date.parse(s.t);
    if (!Number.isFinite(tMs)) continue;
    if (!Number.isFinite(s.bpm) || s.bpm <= 0 || s.bpm > SLEEP_HEART_RATE_MAX_BPM) continue;
    samples.push({ tMs, bpm: s.bpm });
  }
  samples.sort((a, b) => a.tMs - b.tMs);
  const result: AppleHealthSleepHeartRate = { status: samples.length > 0 ? "ok" : "empty", samples };
  if (
    typeof r.restingBpm === "number" &&
    Number.isFinite(r.restingBpm) &&
    r.restingBpm > 0 &&
    r.restingBpm <= SLEEP_HEART_RATE_MAX_BPM
  ) {
    result.restingBpm = r.restingBpm;
  }
  return result;
}

/** The heart-rate samples for the night that ends on `date`.
 *
 *  Never throws. See the status words above. */
export async function readAppleHealthSleepHeartRate(date: string, options?: AppleHealthReadOptions): Promise<AppleHealthSleepHeartRate> {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("sleep") || !isLocalDayKey(date)) return { status: "unavailable", samples: [] };
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.sleepHeartRate !== "function") return { status: "unavailable", samples: [] };
  try {
    const raw = await sharedRead(plugin, `sleep-hr:${date}`, () => plugin.sleepHeartRate!({ date }), options);
    return sanitizeAppleHealthSleepHeartRate(raw);
  } catch {
    return { status: "unavailable", samples: [] };
  }
}

/* ── Blood glucose (read only) ──────────────────────────────────────────────
 *
 *  Research and owner decisions: vault note
 *  projects/native-apps/vitamin-tracker/sessions/2026-12-08-glucose-*.md.
 *
 *  - Read when a screen opens; nothing is cached, stored or synced, and no
 *    value, statistic or summary may reach analytics or the AI coach.
 *  - Apple Health is retrospective: Dexcom writes about 3 h late, Libre needs a
 *    bridge app. The UI always shows when the newest reading was taken.
 *  - Readings are never interpolated: gaps stay gaps.
 *  Status words are the same as the sleep heart-rate read. */

export type AppleHealthGlucoseStatus = "ok" | "unavailable" | "denied" | "empty";

export interface AppleHealthGlucoseSample {
  /** Reading instant, epoch milliseconds. */
  tMs: number;
  /** Always mg/dL here; the UI converts for display. */
  mgDl: number;
  /** HealthKit's meal-time tag, when the writer set one. */
  mealTime?: "before" | "after";
  /** True for a reading the person typed in (often a finger-stick). */
  userEntered?: boolean;
  /** The app or device that wrote it, e.g. "Dexcom G7". */
  source?: string;
}

export interface AppleHealthGlucoseReadings {
  status: AppleHealthGlucoseStatus;
  /** Ascending by time. */
  samples: AppleHealthGlucoseSample[];
}

export interface AppleHealthGlucoseDay {
  date: string;
  avgMgDl: number;
  minMgDl?: number;
  maxMgDl?: number;
}

export interface AppleHealthGlucoseDaily {
  status: AppleHealthGlucoseStatus;
  /** Ascending by date; days with no readings are absent. */
  days: AppleHealthGlucoseDay[];
}

/** Anything outside this is a bad sample, not a reading (≈0.6–55 mmol/L). */
const GLUCOSE_MIN_MG_DL = 10;
const GLUCOSE_MAX_MG_DL = 1000;

function plausibleGlucose(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= GLUCOSE_MIN_MG_DL && value <= GLUCOSE_MAX_MG_DL;
}

/** Narrow a bridge payload to usable readings; anything unreadable is dropped. */
export function sanitizeAppleHealthGlucoseReadings(raw: unknown): AppleHealthGlucoseReadings {
  if (!raw || typeof raw !== "object") return { status: "unavailable", samples: [] };
  const r = raw as Record<string, unknown>;
  if (r.status === "unavailable") return { status: "unavailable", samples: [] };
  if (r.status === "denied") return { status: "denied", samples: [] };
  const list = Array.isArray(r.samples) ? r.samples : [];
  const samples: AppleHealthGlucoseSample[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.t !== "string" || !plausibleGlucose(s.mgDl)) continue;
    const tMs = Date.parse(s.t);
    if (!Number.isFinite(tMs)) continue;
    const sample: AppleHealthGlucoseSample = { tMs, mgDl: s.mgDl };
    if (s.mealTime === "before" || s.mealTime === "after") sample.mealTime = s.mealTime;
    if (typeof s.userEntered === "boolean") sample.userEntered = s.userEntered;
    if (typeof s.source === "string" && s.source.trim()) sample.source = s.source.trim().slice(0, 80);
    samples.push(sample);
  }
  samples.sort((a, b) => a.tMs - b.tMs);
  return { status: samples.length > 0 ? "ok" : "empty", samples };
}

/** Narrow a daily-summary payload; days without a usable average are dropped. */
export function sanitizeAppleHealthGlucoseDaily(raw: unknown): AppleHealthGlucoseDaily {
  if (!raw || typeof raw !== "object") return { status: "unavailable", days: [] };
  const r = raw as Record<string, unknown>;
  if (r.status === "unavailable") return { status: "unavailable", days: [] };
  if (r.status === "denied") return { status: "denied", days: [] };
  const list = Array.isArray(r.days) ? r.days : [];
  const byDate = new Map<string, AppleHealthGlucoseDay>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const d = item as Record<string, unknown>;
    if (typeof d.date !== "string" || !isLocalDayKey(d.date) || !plausibleGlucose(d.avgMgDl)) continue;
    const day: AppleHealthGlucoseDay = { date: d.date, avgMgDl: d.avgMgDl };
    if (plausibleGlucose(d.minMgDl)) day.minMgDl = d.minMgDl;
    if (plausibleGlucose(d.maxMgDl)) day.maxMgDl = d.maxMgDl;
    byDate.set(d.date, day);
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { status: days.length > 0 ? "ok" : "empty", days };
}

/** Raw readings between two instants (the native side caps a read at 15 days).
 *  Never throws. */
export async function readAppleHealthGlucoseReadings(startMs: number, endMs: number, options?: AppleHealthReadOptions): Promise<AppleHealthGlucoseReadings> {
  if (!isAppleHealthEnabled() || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { status: "unavailable", samples: [] };
  }
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.bloodGlucoseSamples !== "function") return { status: "unavailable", samples: [] };
  try {
    const raw = await sharedRead(
      plugin,
      `glucose:${startMs}:${endMs}`,
      () => plugin.bloodGlucoseSamples!({ startIso: new Date(startMs).toISOString(), endIso: new Date(endMs).toISOString() }),
      options,
    );
    return sanitizeAppleHealthGlucoseReadings(raw);
  } catch {
    return { status: "unavailable", samples: [] };
  }
}

/** Daily average, lowest and highest for the last `days` days. Never throws. */
export async function readAppleHealthGlucoseDaily(days = 90, options?: AppleHealthReadOptions): Promise<AppleHealthGlucoseDaily> {
  if (!isAppleHealthEnabled()) return { status: "unavailable", days: [] };
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.bloodGlucoseDaily !== "function") return { status: "unavailable", days: [] };
  const window = Math.min(365, Math.max(1, Math.round(days)));
  try {
    const raw = await sharedRead(plugin, `glucose-daily:${window}`, () => plugin.bloodGlucoseDaily!({ days: window }), options);
    return sanitizeAppleHealthGlucoseDaily(raw);
  } catch {
    return { status: "unavailable", days: [] };
  }
}

/** True on a native build whose plugin can read glucose. */
export function canReadAppleHealthGlucose(): boolean {
  const plugin = nativePlugin();
  return !!plugin && typeof plugin.bloodGlucoseSamples === "function";
}

export function hasAskedGlucoseAccess(): boolean {
  try {
    return window.localStorage.getItem(APPLE_HEALTH_GLUCOSE_ASKED_KEY) === "true";
  } catch {
    return false;
  }
}

function markGlucoseAccessAsked(): void {
  try {
    window.localStorage.setItem(APPLE_HEALTH_GLUCOSE_ASKED_KEY, "true");
  } catch {
    /* storage unavailable: the ask repeats next launch at worst */
  }
}

let glucoseAsk: Promise<void> | null = null;

/** Once per install, for a person who connected Apple Health before glucose was
 *  requested: show the permission sheet again so the Glucose card can read it.
 *  Same rules as `ensureSleepHeartRateAccess`: flag first, shared pending ask,
 *  never rejects. */
export function ensureGlucoseAccess(): Promise<void> {
  if (glucoseAsk) return glucoseAsk;
  if (!isAppleHealthEnabled() || hasAskedGlucoseAccess() || !canReadAppleHealthGlucose()) return Promise.resolve();
  markGlucoseAccessAsked();
  const pending = requestAppleHealthAccess()
    .catch(() => undefined)
    .finally(() => {
      glucoseAsk = null;
    });
  glucoseAsk = pending;
  return pending;
}
