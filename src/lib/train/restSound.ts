import { cue, preloadSfx } from "../sfx";
import { haptic } from "../haptics";
import { playNativeRestChime } from "../nativeWorkout";
import type { RestCue } from "./rest";

/**
 * Rest timer audio and haptics. Sound follows Train settings › Rest timer
 * sound (on its own switch, so it plays even with app sound effects off). The
 * ticks use the ambient audio session: they mix with music and the silent
 * switch mutes them. In the iOS app the chime plays natively, lowers music for
 * a moment and is heard with the silent switch on. Haptics always play (Reduce
 * Motion aside): a tick per count, and a success buzz when rest is up.
 */
export function preloadRestSounds(sound: boolean): void {
  if (sound) preloadSfx(["restTick", "restBell"], true);
}

export function playRestCue(kind: RestCue, sound: boolean): void {
  const native = sound && kind === "bell" && playNativeRestChime();
  cue(kind === "bell" ? "restBell" : "restTick", { force: true, sound: sound && !native });
}

/** Rest started (set ticked, or Start in the countdown). */
export function restStarted(): void {
  haptic("medium");
}
