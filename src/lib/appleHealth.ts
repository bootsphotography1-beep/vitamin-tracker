/** Apple Health bridge (design: docs/design/mike-personalized-nutrition).
 *
 *  The native `MikeHealth` plugin is a SEPARATE ticket. This file is the
 *  web-side contract only, and it is deliberately honest about the gap:
 *
 *   - Outside native iOS every call is a NO-OP or reports the platform as
 *     UNAVAILABLE. It never pretends to have read health data, and it
 *     never throws "not supported" at the UI.
 *   - The plugin is reached through the Capacitor global the native shell
 *     injects (`window.Capacitor.Plugins.MikeHealth`). There is no root
 *     dependency on @capacitor/core here: the web build must not need it.
 *   - Health data is read ONLY after the person opts in, and no sample is
 *     ever cached: every read asks the plugin for the selected day.
 *   - A permission error from the native side is NOT swallowed — it reaches
 *     the UI so the screen can offer help and retry. Only the unsupported
 *     platform answers "false" quietly. */

export const APPLE_HEALTH_PLUGIN_NAME = "MikeHealth";

/** The only local state Apple Health keeps: the person's own enablement
 *  preference. Authorization itself lives in Apple Health. */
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

/** Ask for read access to active energy.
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
 *  This is the ONLY thing Apple Health persists: no sample, no total, no
 *  authorization state. Returns false when the write failed, so a caller
 *  never claims a preference was stored when it was not. */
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
