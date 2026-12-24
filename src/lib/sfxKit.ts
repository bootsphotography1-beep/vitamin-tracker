import type { HapticKind } from "./haptics";

/** Every sound Mike can make. */
export type SfxCue =
  | "tap"
  | "select"
  | "tick"
  | "advance"
  | "back"
  | "line"
  | "pop"
  | "success"
  | "warning"
  | "night"
  | "hello"
  | "dawn"
  | "begin"
  | "restTick"
  | "restBell";

/** One haptic, placed on a transient of the sound (ms from its start). */
export interface SfxHaptic {
  at: number;
  kind: HapticKind;
}

export interface SfxKitEntry {
  /** File in `public/sfx/`. Aliases share a file and change rate or level. */
  file: string;
  /** Playback level, 0–1, before the master level. */
  gain: number;
  /** Playback rate: below 1 is lower and slower. */
  rate?: number;
  /** Haptics, timed to the transients measured in the finished file. */
  haptics: SfxHaptic[];
  /** Shortest gap between two plays, so a fast scroll never machine-guns. */
  minGapMs?: number;
}

/**
 * Mike's onboarding sound kit (design-log 2026-12-01 · "Onboarding sound
 * kit"). The files were sourced through the media-use skill — the HeyGen
 * sound catalog and its bundled Pixabay library — then trimmed, faded,
 * peak-normalised to −1 dBFS and encoded to 96 kbps mono MP3. Sources and
 * track ids are listed in `public/sfx/CREDITS.md`.
 *
 * The haptic times come from an onset analysis of each finished file
 * (5 ms RMS frames), so a buzz lands on the note or the thud you hear:
 *
 *   tap      soft muted tap, peak 20 ms
 *   select   tiny click, peak 25 ms
 *   tick     key tick, peak 15 ms
 *   advance  airy whoosh, crest 135 ms
 *   pop      whoosh into a hollow pop, pop at 250 ms
 *   success  two rising notes, 30 ms and 315 ms
 *   warning  low error tone, 30 ms
 *   night    deep swell, crest ~1.8 s (no haptic: it is ambience)
 *   hello    bell chord strum, notes at 40, 345 and 660 ms
 *   dawn     ascending bells at 50, 155, 220, 325, 395, peak 485 ms
 *   begin    whoosh 450 ms into a soft bass thud at 595 ms
 */
export const SFX_KIT: Record<SfxCue, SfxKitEntry> = {
  tap: { file: "tap.mp3", gain: 0.5, haptics: [{ at: 15, kind: "light" }], minGapMs: 40 },
  select: { file: "select.mp3", gain: 0.6, haptics: [{ at: 20, kind: "selection" }], minGapMs: 40 },
  tick: { file: "tick.mp3", gain: 0.55, haptics: [{ at: 10, kind: "selection" }], minGapMs: 45 },
  advance: { file: "advance.mp3", gain: 0.22, haptics: [{ at: 120, kind: "light" }], minGapMs: 120 },
  back: { file: "advance.mp3", gain: 0.16, rate: 0.84, haptics: [], minGapMs: 120 },
  line: { file: "advance.mp3", gain: 0.1, rate: 0.92, haptics: [] },
  pop: { file: "pop.mp3", gain: 0.22, haptics: [{ at: 250, kind: "light" }] },
  success: {
    file: "success.mp3",
    gain: 0.45,
    haptics: [
      { at: 30, kind: "light" },
      { at: 315, kind: "success" },
    ],
    minGapMs: 400,
  },
  warning: { file: "warning.mp3", gain: 0.25, haptics: [{ at: 30, kind: "warning" }], minGapMs: 400 },
  night: { file: "night.mp3", gain: 0.35, haptics: [] },
  hello: {
    file: "hello.mp3",
    gain: 0.4,
    haptics: [
      { at: 40, kind: "light" },
      { at: 345, kind: "selection" },
      { at: 660, kind: "light" },
    ],
  },
  dawn: {
    file: "dawn.mp3",
    gain: 0.5,
    haptics: [
      { at: 50, kind: "selection" },
      { at: 155, kind: "selection" },
      { at: 220, kind: "selection" },
      { at: 325, kind: "selection" },
      { at: 395, kind: "light" },
      { at: 485, kind: "medium" },
    ],
  },
  begin: {
    file: "begin.mp3",
    gain: 0.45,
    haptics: [
      { at: 0, kind: "light" },
      { at: 450, kind: "light" },
      { at: 595, kind: "medium" },
    ],
  },
  // Rest timer (Train): soft ticks at 3-2-1, then the ding. rest-chime.mp3 is an
  // original single bell ding synthesized for Mike (see public/sfx/CREDITS.md). The
  // iOS app plays the same recording natively (App/Sounds/rest-chime.wav). The person can
  // pick another file for it: src/lib/train/restTones.ts.
  restTick: { file: "tick.mp3", gain: 0.45, rate: 1.12, haptics: [{ at: 10, kind: "selection" }], minGapMs: 600 },
  restBell: { file: "rest-chime.mp3", gain: 1, haptics: [{ at: 5, kind: "success" }], minGapMs: 1500 },
};

/** The cues the onboarding plays, loaded as soon as it opens. */
export const ONBOARDING_SFX: SfxCue[] = [
  "tap",
  "select",
  "tick",
  "advance",
  "pop",
  "success",
  "warning",
  "night",
  "hello",
  "dawn",
  "begin",
];
