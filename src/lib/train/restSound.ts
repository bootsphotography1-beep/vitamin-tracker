import { cue, preloadSfx, preloadSfxFile, previewSfx } from "../sfx";
import { haptic } from "../haptics";
import { playNativeRestChime } from "../nativeWorkout";
import type { RestCue } from "./rest";
import { restTone, type RestToneId } from "./restTones";

/** The slider's 0 to 100, with full volume for a value that is missing or broken. */
export function restVolume(percent: number | undefined): number {
  return typeof percent === "number" && Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 100;
}

/** Hearing is not linear: squared, the middle of the slider sounds about half as loud. */
export const restGain = (percent: number | undefined) => (restVolume(percent) / 100) ** 2;

const mp3 = (tone?: RestToneId) => `${restTone(tone).file}.mp3`;

/**
 * Rest timer audio and haptics. Sound follows Train settings › Rest timer
 * sound (on its own switch, so it plays even with app sound effects off). The
 * ticks use the ambient audio session: they mix with music and the silent
 * switch mutes them. In the iOS app the chime plays natively, lowers music for
 * a moment and is heard with the silent switch on. The volume slider sets both, but not the
 * notification: iOS plays that at the ringer volume. Haptics always play (Reduce
 * Motion aside): a tick per count, and a success buzz when rest is up.
 */
export function preloadRestSounds(sound: boolean, tone?: RestToneId): void {
  if (!sound) return;
  preloadSfx(["restTick"], true);
  preloadSfxFile(mp3(tone));
}

export function playRestCue(kind: RestCue, sound: boolean, tone?: RestToneId, volume?: number, endAt?: number): void {
  const gain = restGain(volume);
  const audible = sound && gain > 0;
  if (kind === "tick") return cue("restTick", { force: true, sound: audible, gain });
  const native = audible && playNativeRestChime(restTone(tone).id, gain, endAt,
    () => previewSfx(mp3(tone), gain));
  cue("restBell", { force: true, sound: audible && !native, gain, file: mp3(tone) });
}

/** Play a sound the person is choosing, the way it will ring when a rest ends. A quick second tap replaces the first. */
export function previewRestTone(tone: RestToneId, volume?: number): void {
  const gain = restGain(volume);
  if (gain > 0 && !playNativeRestChime(tone, gain, undefined, () => previewSfx(mp3(tone), gain))) previewSfx(mp3(tone), gain);
}

/** Rest started (set ticked, or Start in the countdown). */
export function restStarted(): void {
  haptic("medium");
}
