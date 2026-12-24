import { cue, preloadSfx, preloadSfxFile, previewSfx } from "../sfx";
import { haptic } from "../haptics";
import { playNativeRestChime } from "../nativeWorkout";
import type { RestCue } from "./rest";
import { restGain, restTone, type RestToneId } from "./restTones";

const mp3 = (tone?: RestToneId) => `${restTone(tone).file}.mp3`;

/**
 * Rest timer audio and haptics. Sound follows Train settings › Rest timer
 * sound (on its own switch, so it plays even with app sound effects off). The
 * ticks use the ambient audio session: they mix with music and the silent
 * switch mutes them. In the iOS app the chime plays natively, lowers music for
 * a moment and is heard with the silent switch on, also when Mike is in the background
 * (MikeRestRinger). The volume slider sets both. Haptics always play (Reduce
 * Motion aside): a tick per count, and a success buzz when rest is up.
 */
export function preloadRestSounds(sound: boolean, tone?: RestToneId): void {
  if (!sound) return;
  preloadSfx(["restTick"], true);
  preloadSfxFile(mp3(tone));
}

export function playRestCue(kind: RestCue, sound: boolean, tone?: RestToneId, volume?: number): void {
  const gain = restGain(volume);
  const audible = sound && gain > 0;
  if (kind === "tick") return cue("restTick", { force: true, sound: audible, gain });
  const native = audible && playNativeRestChime(restTone(tone).id, gain);
  cue("restBell", { force: true, sound: audible && !native, gain, file: mp3(tone) });
}

/** Play a sound the person is choosing, the way it will ring when a rest ends. A quick second tap replaces the first. */
export function previewRestTone(tone: RestToneId, volume?: number): void {
  const gain = restGain(volume);
  if (gain > 0 && !playNativeRestChime(tone, gain)) previewSfx(mp3(tone), gain);
}

/** Rest started (set ticked, or Start in the countdown). */
export function restStarted(): void {
  haptic("medium");
}
