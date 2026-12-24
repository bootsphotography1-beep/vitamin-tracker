import { cue, preloadSfx, preloadSfxFile, previewSfx } from "../sfx";
import { haptic } from "../haptics";
import { playNativeRestChime } from "../nativeWorkout";
import type { RestCue } from "./rest";
import { restTone, type RestToneId } from "./restTones";

const mp3 = (tone?: RestToneId) => `${restTone(tone).file}.mp3`;

/**
 * Rest timer audio and haptics. Sound follows Train settings › Rest timer
 * sound (on its own switch, so it plays even with app sound effects off). The
 * ticks use the ambient audio session: they mix with music and the silent
 * switch mutes them. In the iOS app the chime plays natively, lowers music for
 * a moment and is heard with the silent switch on. Haptics always play (Reduce
 * Motion aside): a tick per count, and a success buzz when rest is up.
 */
export function preloadRestSounds(sound: boolean, tone?: RestToneId): void {
  if (!sound) return;
  preloadSfx(["restTick"], true);
  preloadSfxFile(mp3(tone));
}

export function playRestCue(kind: RestCue, sound: boolean, tone?: RestToneId): void {
  if (kind === "tick") return cue("restTick", { force: true, sound });
  const native = sound && playNativeRestChime(restTone(tone).id);
  cue("restBell", { force: true, sound: sound && !native, file: mp3(tone) });
}

/** Play a sound the person is choosing, the way it will ring when a rest ends. A quick second tap replaces the first. */
export function previewRestTone(tone: RestToneId): void {
  if (!playNativeRestChime(tone)) previewSfx(mp3(tone));
}

/** Rest started (set ticked, or Start in the countdown). */
export function restStarted(): void {
  haptic("medium");
}
