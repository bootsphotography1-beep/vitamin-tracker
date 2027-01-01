/**
 * Mike — TypeScript bridge to the iOS app-local `MikeNotifications` Capacitor
 * plugin (`native/ios/App/App/MikeNotificationsPlugin.swift`).
 *
 * Mirrors `src/lib/nativeFoodVision.ts` / `src/lib/appleHealth.ts`: zero extra
 * npm packages; reads `window.Capacitor.Plugins.MikeNotifications` on iOS and
 * returns cleanly on web. No browser notification APIs are invoked.
 */
import type {
  MealCheckInSlot,
  MealCheckInWidgetSnapshot,
  MissedMealScheduleItem,
  NotificationPrivacyMode,
} from "./mealCheckInNotifications";
import type { TodayWidgetSnapshot } from "./todayWidgetSnapshot";
import type { RestToneId } from "./train/restTones";
import type { TrainingWidgetSnapshot } from "./trainingWidgetSnapshot";

export type NotificationAccessStatus =
  | "not_determined"
  | "authorized"
  | "denied"
  | "provisional";

export interface MikeNotificationAccessResult {
  supported: boolean;
  status: NotificationAccessStatus;
  soundEnabled?: boolean;
  widgetKitAvailable: boolean;
}

export interface SyncMealCheckInRemindersOptions {
  items: readonly MissedMealScheduleItem[];
}

export interface SyncMealCheckInRemindersResult {
  scheduled: number;
  skipped: boolean;
}

export interface SendTestMealNotificationOptions {
  title: string;
  subtitle?: string;
  body?: string;
  privacyMode: NotificationPrivacyMode;
  mealSlot?: MealCheckInSlot;
}

/** One nutrient nudge for the native queue: the copy, the fire time and an opaque note id.
 *  Never a nutrient id, a percentage or anything from the diary. */
export interface NativeNutrientNudge {
  id: string;
  fireAt: string;
  title: string;
  body: string;
}

export interface SyncNutrientNudgesResult {
  scheduled: number;
  skipped: boolean;
}

/** One randomized water reminder for the native queue: the copy, the fire time and an opaque id. */
export interface NativeWaterReminder {
  id: string;
  fireAt: string;
  title: string;
  body: string;
}

export interface SyncWaterRemindersResult {
  scheduled: number;
  skipped: boolean;
}

/** The alert at the end of a rest. iOS keeps `tone`, `title` and `template` for a rest a heart strap starts while the web view sleeps. */
export interface RestAlert {
  /** Epoch milliseconds; 0 clears the alert. */
  endAt: number;
  sound: boolean;
  /** Which bundled sound rings, when `sound` is on. */
  tone: RestToneId;
  /** The chime's gain. iOS controls notification volume separately. */
  volume?: number;
  title: string;
  /** What the alert says, with the length of the rest in it. */
  body: string;
  /** The same sentence with "{time}" where the length goes. */
  template: string;
}

export async function setRestEnd(alert: RestAlert) {
  try { await nativePlugin()?.setRestEnd?.(alert); }
  catch { /* The foreground clock still runs without notifications. */ }
}

/** Asks for notifications the first time a rest starts, so the alert behind the lock
 *  screen can ring. iOS shows the question once. True only when it was just allowed. */
export async function askForRestAlerts(): Promise<boolean> {
  if (!nativePlugin() || document.hidden) return false;
  const access = await getNotificationAccessStatus();
  // Provisional authorization only delivers quietly. Ask for full alerts.
  if (!access.supported || (access.status !== "not_determined" && access.status !== "provisional")) return false;
  return (await requestNotificationAccess()).status === "authorized";
}

interface MikeNotificationsPlugin {
  sendFoundingNotice?(): Promise<{ sent: boolean }>;
  setRestEnd?(options: RestAlert): Promise<void>;
  getNotificationAccessStatus(): Promise<MikeNotificationAccessResult>;
  requestNotificationAccess(): Promise<MikeNotificationAccessResult>;
  syncMealCheckInReminders(
    options: SyncMealCheckInRemindersOptions,
  ): Promise<SyncMealCheckInRemindersResult>;
  clearMealReminders(): Promise<void>;
  sendTestMealNotification(options: SendTestMealNotificationOptions): Promise<{ success: boolean }>;
  syncWidgetSnapshot(options: { snapshot: MealCheckInWidgetSnapshot }): Promise<void>;
  syncTodayWidgetSnapshot?(options: { snapshot: TodayWidgetSnapshot }): Promise<void>;
  syncWaterWidget?(options: { state: WaterWidgetState; taken: readonly string[] }): Promise<{ taps?: unknown }>;
  syncTrainingWidget?(options: { snapshot: TrainingWidgetSnapshot }): Promise<void>;
  syncNutrientNudges?(options: { items: readonly NativeNutrientNudge[] }): Promise<SyncNutrientNudgesResult>;
  clearNutrientNudges?(): Promise<void>;
  syncWaterReminders?(options: { items: readonly NativeWaterReminder[] }): Promise<SyncWaterRemindersResult>;
  clearWaterReminders?(): Promise<void>;
  openNotificationSettings?(): Promise<{ opened: boolean }>;
}

interface CapacitorGlobal {
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
}

function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { Capacitor?: CapacitorGlobal };
  return w.Capacitor ?? null;
}

function nativePlugin(): MikeNotificationsPlugin | null {
  const cap = capacitorGlobal();
  try {
    if (cap?.getPlatform?.() !== "ios") return null;
    const candidate = cap.Plugins?.MikeNotifications;
    return candidate && typeof candidate === "object" ? candidate as MikeNotificationsPlugin : null;
  } catch {
    return null;
  }
}

/** The native side checks both app state and existing permission immediately before delivery. */
export async function sendFoundingNotice(): Promise<boolean> {
  try {
    return (await nativePlugin()?.sendFoundingNotice?.())?.sent === true;
  } catch {
    return false;
  }
}

export function isNativeNotificationsAvailable(): boolean {
  return nativePlugin() !== null;
}

const WEB_NOOP_ACCESS: MikeNotificationAccessResult = {
  supported: false,
  status: "not_determined",
  widgetKitAvailable: false,
};

export async function getNotificationAccessStatus(): Promise<MikeNotificationAccessResult> {
  const plugin = nativePlugin();
  if (!plugin) return WEB_NOOP_ACCESS;
  try {
    return await plugin.getNotificationAccessStatus();
  } catch {
    return WEB_NOOP_ACCESS;
  }
}

export async function requestNotificationAccess(): Promise<MikeNotificationAccessResult> {
  const plugin = nativePlugin();
  if (!plugin) return WEB_NOOP_ACCESS;
  try {
    return await plugin.requestNotificationAccess();
  } catch {
    return WEB_NOOP_ACCESS;
  }
}

export async function syncMealCheckInReminders(
  options: SyncMealCheckInRemindersOptions,
): Promise<SyncMealCheckInRemindersResult> {
  const plugin = nativePlugin();
  if (!plugin) return { scheduled: 0, skipped: true };
  try {
    return await plugin.syncMealCheckInReminders(options);
  } catch {
    return { scheduled: 0, skipped: true };
  }
}

export async function clearMealReminders(): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin) return;
  try {
    await plugin.clearMealReminders();
  } catch {
    // No-op on failure; native state is authoritative.
  }
}

export async function sendTestMealNotification(
  options: SendTestMealNotificationOptions,
): Promise<boolean> {
  const plugin = nativePlugin();
  if (!plugin) return false;
  try {
    return (await plugin.sendTestMealNotification(options)).success === true;
  } catch {
    return false;
  }
}

export async function syncWidgetSnapshot(snapshot: MealCheckInWidgetSnapshot): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin) return;
  try {
    await plugin.syncWidgetSnapshot({ snapshot });
  } catch {
    // No-op on failure.
  }
}

export async function syncTodayWidgetSnapshot(snapshot: TodayWidgetSnapshot): Promise<void> {
  try {
    await nativePlugin()?.syncTodayWidgetSnapshot?.({ snapshot });
  } catch {
    // Keep Today usable if the shared container is unavailable.
  }
}

/** Sends the Training widgets their week. */
export async function syncTrainingWidget(snapshot: TrainingWidgetSnapshot): Promise<void> {
  try {
    await nativePlugin()?.syncTrainingWidget?.({ snapshot });
  } catch {
    // The widgets keep the last week they had, and start a new one by themselves.
  }
}

/** What the home-screen Water widget shows. */
export interface WaterWidgetState {
  date: string;
  cutoffHour: number;
  unit: "oz" | "ml";
  goalMl: number;
  totalMl: number;
}

/** Sends the Water widget its day and returns the taps made on it that the app has not logged yet.
 *  `taken` are taps now in the log. Null where there is no such widget, or the call failed. */
export async function syncWaterWidget(state: WaterWidgetState, taken: readonly string[] = []): Promise<unknown[] | null> {
  try {
    const result = await nativePlugin()?.syncWaterWidget?.({ state, taken });
    return result ? (Array.isArray(result.taps) ? result.taps : []) : null;
  } catch {
    return null;
  }
}

/** Only these keys ever cross the bridge for a nudge. */
const NUDGE_WIRE_KEYS = ["id", "fireAt", "title", "body"] as const;

/** Replace the single pending nutrient nudge (an empty list clears it).
 *  Web and dev: a safe no-op. An older native build without the method: skipped. */
export async function syncNutrientNudges(items: readonly NativeNutrientNudge[]): Promise<SyncNutrientNudgesResult> {
  const plugin = nativePlugin();
  if (!plugin?.syncNutrientNudges) return { scheduled: 0, skipped: true };
  const wire = items.slice(0, 1).map((item) => {
    const out: Record<string, string> = {};
    for (const key of NUDGE_WIRE_KEYS) out[key] = String(item[key]);
    return out as unknown as NativeNutrientNudge;
  });
  try {
    return await plugin.syncNutrientNudges({ items: wire });
  } catch {
    return { scheduled: 0, skipped: true };
  }
}

export async function clearNutrientNudges(): Promise<boolean | undefined> {
  const plugin = nativePlugin();
  if (!plugin?.clearNutrientNudges) return;
  try {
    await plugin.clearNutrientNudges();
    return true;
  } catch {
    return false; // Retry on the next planner tick.
  }
}

/** Only these keys ever cross the bridge for a water reminder. */
const WATER_REMINDER_WIRE_KEYS = ["id", "fireAt", "title", "body"] as const;

/** Replace the pending water reminders (an empty list clears them).
 *  Web and dev: a safe no-op. An older native build without the method: skipped. */
export async function syncWaterReminders(items: readonly NativeWaterReminder[]): Promise<SyncWaterRemindersResult> {
  const plugin = nativePlugin();
  if (!plugin?.syncWaterReminders) return { scheduled: 0, skipped: true };
  const wire = items.map((item) => {
    const out: Record<string, string> = {};
    for (const key of WATER_REMINDER_WIRE_KEYS) out[key] = String(item[key]);
    return out as unknown as NativeWaterReminder;
  });
  try {
    return await plugin.syncWaterReminders({ items: wire });
  } catch {
    return { scheduled: 0, skipped: true };
  }
}

export async function clearWaterReminders(): Promise<boolean | undefined> {
  const plugin = nativePlugin();
  if (!plugin?.clearWaterReminders) return;
  try {
    await plugin.clearWaterReminders();
    return true;
  } catch {
    return false; // Retry on the next planner tick.
  }
}

/** Open Mike's notification settings in iOS Settings (the denied-state recovery). */
export async function openNotificationSettings(): Promise<boolean> {
  const plugin = nativePlugin();
  if (!plugin?.openNotificationSettings) return false;
  try {
    return (await plugin.openNotificationSettings()).opened === true;
  } catch {
    return false;
  }
}
