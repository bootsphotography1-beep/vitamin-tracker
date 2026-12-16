import { cue, preloadSfx } from "../sfx";
import { haptic } from "../haptics";
import type { RestCue } from "./rest";

/**
 * Rest timer audio and haptics. Sound follows Train settings › Rest timer
 * sound (on its own switch, so it plays even with app sound effects off), on
 * the ambient audio session: it mixes with music and the silent switch mutes
 * it. Haptics always play (Reduce Motion aside): a tick per count, and a
 * success buzz when rest is up.
 */
export function preloadRestSounds(sound: boolean): void {
  if (sound) preloadSfx(["restTick", "restBell"], true);
}

export function playRestCue(kind: RestCue, sound: boolean): void {
  cue(kind === "bell" ? "restBell" : "restTick", { force: true, sound });
}

/** Rest started (set ticked, or Start in the countdown). */
export function restStarted(): void {
  haptic("medium");
}
