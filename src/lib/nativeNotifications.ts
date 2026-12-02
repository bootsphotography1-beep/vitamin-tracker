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

export type NotificationAccessStatus =
  | "not_determined"
  | "authorized"
  | "denied"
  | "provisional";

export interface MikeNotificationAccessResult {
  supported: boolean;
  status: NotificationAccessStatus;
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

interface MikeNotificationsPlugin {
  getNotificationAccessStatus(): Promise<MikeNotificationAccessResult>;
  requestNotificationAccess(): Promise<MikeNotificationAccessResult>;
  syncMealCheckInReminders(
    options: SyncMealCheckInRemindersOptions,
  ): Promise<SyncMealCheckInRemindersResult>;
  clearMealReminders(): Promise<void>;
  sendTestMealNotification(options: SendTestMealNotificationOptions): Promise<{ success: boolean }>;
  syncWidgetSnapshot(options: { snapshot: MealCheckInWidgetSnapshot }): Promise<void>;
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
