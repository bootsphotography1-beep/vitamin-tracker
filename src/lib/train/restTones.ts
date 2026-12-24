import { msg } from "../../i18n";

/**
 * The sounds a rest can end with (Train settings › Rest timer sound). Each is bundled twice:
 * `public/sfx/<file>.mp3` for the web and `App/Sounds/<file>.wav` for iOS, which plays it in the
 * app and in the notification. `MikeRestChime` in MikeWorkoutPlugin.swift lists the same ids.
 * All but the bell come from scripts/rest-sounds.mjs.
 */
export const REST_TONES = [
  { id: "classic-bell", file: "rest-chime", label: msg("Classic bell") },
  { id: "soft-chime", file: "rest-soft-chime", label: msg("Soft chime") },
  { id: "double-tap", file: "rest-double-tap", label: msg("Double tap") },
  { id: "crisp-ping", file: "rest-crisp-ping", label: msg("Crisp ping") },
  { id: "warm-gong", file: "rest-warm-gong", label: msg("Warm gong") },
  { id: "bright-marimba", file: "rest-bright-marimba", label: msg("Bright marimba") },
  { id: "airy-ding", file: "rest-airy-ding", label: msg("Airy ding") },
  { id: "digital-beep", file: "rest-digital-beep", label: msg("Digital beep") },
  { id: "glass-tone", file: "rest-glass-tone", label: msg("Glass tone") },
  { id: "deep-pulse", file: "rest-deep-pulse", label: msg("Deep pulse") },
] as const;

export type RestTone = (typeof REST_TONES)[number];
export type RestToneId = RestTone["id"];

/** The volume slider's 0 to 100, with full volume for a value that is missing or broken. */
export function restVolume(percent: number | undefined): number {
  return typeof percent === "number" && Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 100;
}

/** Hearing is not linear: squared, the middle of the slider sounds about half as loud. */
export const restGain = (percent: number | undefined) => (restVolume(percent) / 100) ** 2;

/** The chosen sound, or the bell when nothing (or something this version doesn't know) was chosen. */
export function restTone(id: string | undefined): RestTone {
  return REST_TONES.find(tone => tone.id === id) ?? REST_TONES[0];
}
