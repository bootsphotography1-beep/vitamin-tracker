/**
 * Bridge to the app-local `MikeWorkout` Capacitor plugin
 * (`native/ios/App/App/MikeWorkoutPlugin.swift`): the workout Live Activity and
 * the chime at the end of a rest. On the web every call is a quiet no-op.
 */
import type { RestToneId } from "./train/restTones";
import type { WorkoutActivity } from "./train/workoutActivity";

interface MikeWorkoutPlugin {
  /** Starts, updates or (with null) ends the Live Activity. */
  syncActivity(options: { workout: WorkoutActivity | null }): Promise<void>;
  playRestChime(options: { tone: RestToneId; volume: number; endAt?: number }): Promise<void>;
}

function nativePlugin(): MikeWorkoutPlugin | null {
  try {
    const cap = (window as unknown as {
      Capacitor?: { getPlatform?: () => string; Plugins?: Record<string, unknown> };
    }).Capacitor;
    if (cap?.getPlatform?.() !== "ios") return null;
    const candidate = cap.Plugins?.MikeWorkout;
    return candidate && typeof candidate === "object" ? candidate as MikeWorkoutPlugin : null;
  } catch {
    return null;
  }
}

export async function syncWorkoutActivity(workout: WorkoutActivity | null): Promise<void> {
  try { await nativePlugin()?.syncActivity({ workout }); }
  catch { /* Live Activities can be off or unavailable; the in-app timer still runs. */ }
}

/** Plays the chime through the app's own audio session, which lowers music instead of
 *  stopping it. False when the web player should ring instead. Behind the lock screen
 *  the native side rings on its own clock, so this stays quiet there. `volume` is a gain, 0 to 1. */
export function playNativeRestChime(tone: RestToneId, volume: number, endAt?: number, failed?: () => void): boolean {
  const plugin = nativePlugin();
  if (!plugin) return false;
  // The scheduled notification owns hidden playback. Do not fall back to Web Audio.
  if (document.hidden) return true;
  if (typeof plugin.playRestChime !== "function") return false;
  try {
    void plugin.playRestChime({ tone, volume, endAt }).catch(() => {
      if (!document.hidden && (endAt == null || Date.now() - endAt <= 1500)) failed?.();
    });
  } catch { return false; }
  return true;
}
