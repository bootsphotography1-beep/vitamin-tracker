/** Screen-orientation bridge (round 10, D-web). Native iOS rotates the app via
 *  the `MikeOrientation` Capacitor plugin; on the web no plugin exists, so the
 *  Sleep landscape view turns itself 90° in CSS instead.
 *
 *  Follows `nativeShare.ts`: the plugin is read off `window.Capacitor`, and a
 *  missing plugin (or a failing call) is a no-op rather than a throw. */

export interface NativeOrientationPlugin {
  lockLandscape(): Promise<void>;
  lockPortrait(): Promise<void>;
}

interface CapacitorWindow {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: Record<string, unknown>;
  };
}

function orientationPlugin(): NativeOrientationPlugin | null {
  if (typeof window === "undefined") return null;
  const plugin = (window as unknown as CapacitorWindow).Capacitor?.Plugins?.MikeOrientation as
    | NativeOrientationPlugin
    | undefined;
  if (!plugin) return null;
  return typeof plugin.lockLandscape === "function" && typeof plugin.lockPortrait === "function" ? plugin : null;
}

let landscapeLocked = false;
const landscapeLockListeners = new Set<() => void>();

function setLandscapeLocked(next: boolean): void {
  if (landscapeLocked === next) return;
  landscapeLocked = next;
  for (const listener of landscapeLockListeners) listener();
}

/** True while a native landscape lock is active (between `lockLandscape` and `lockPortrait`). */
export function isLandscapeLocked(): boolean {
  return landscapeLocked;
}

/** Subscribe to changes in the native landscape lock state. */
export function subscribeLandscapeLock(listener: () => void): () => void {
  landscapeLockListeners.add(listener);
  return () => {
    landscapeLockListeners.delete(listener);
  };
}

/** True when the native `MikeOrientation` plugin is registered. */
export function hasNativeOrientation(): boolean {
  return orientationPlugin() !== null;
}

/** Ask iOS to rotate to landscape. Resolves `false` on the web / on failure. */
export async function lockLandscape(): Promise<boolean> {
  const plugin = orientationPlugin();
  if (!plugin) return false;
  setLandscapeLocked(true);
  try {
    await plugin.lockLandscape();
    return true;
  } catch {
    setLandscapeLocked(false);
    return false;
  }
}

/** Ask iOS to rotate back to portrait. Resolves `false` on the web / on failure. */
export async function lockPortrait(): Promise<boolean> {
  setLandscapeLocked(false);
  const plugin = orientationPlugin();
  if (!plugin) return false;
  try {
    await plugin.lockPortrait();
    return true;
  } catch {
    return false;
  }
}

/** A portrait viewport is taller than it is wide. */
export function isPortraitViewport(win: Pick<Window, "innerWidth" | "innerHeight"> | undefined = undefined): boolean {
  const view = win ?? (typeof window === "undefined" ? undefined : window);
  if (!view) return false;
  return view.innerHeight > view.innerWidth;
}
