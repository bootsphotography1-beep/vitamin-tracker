import { haptic, markHapticFired } from "./haptics";
import { SFX_KIT, type SfxCue } from "./sfxKit";

/**
 * Mike's sound effects, with haptics that land on each sound's transients.
 *
 * Rules this file keeps:
 *  - SOUND IS OPTIONAL. One switch (You › Sound effects) turns it off; the
 *    haptics still play, because they are their own feedback channel and
 *    `haptic()` already honours Reduce Motion.
 *  - SOUND NEVER INTERRUPTS. The audio session is "ambient" where the engine
 *    supports it: Mike mixes with the person's music and goes quiet with the
 *    silent switch. Nothing plays while the app is hidden.
 *  - NOTHING IS FETCHED UNTIL NEEDED. Files load on `preloadSfx` or the first
 *    play; a cue whose file is not ready yet plays its haptics only.
 *  - IT NEVER THROWS. No Web Audio, a blocked fetch or a failed decode simply
 *    means silence.
 */

const ENABLED_KEY = "mike:sfx-enabled:v1";
export const SFX_ENABLED_EVENT = "mike:sfx-enabled";
const MASTER_LEVEL = 0.9;

type Loaded = AudioBuffer | null;

let context: AudioContext | null = null;
let master: GainNode | null = null;
const buffers = new Map<string, Loaded>();
const loading = new Map<string, Promise<Loaded>>();
const lastPlayed = new Map<SfxCue, number>();
let unlockInstalled = false;
let preview: { source?: AudioBufferSourceNode } | null = null;

/** Whether sound effects are on. On unless the person turned them off. */
export function isSfxEnabled(): boolean {
  try {
    return window.localStorage.getItem(ENABLED_KEY) !== "false";
  } catch {
    return true;
  }
}

/** Turn sound effects on or off. Returns false when the choice could not be saved. */
export function setSfxEnabled(enabled: boolean): boolean {
  try {
    if (enabled) window.localStorage.removeItem(ENABLED_KEY);
    else window.localStorage.setItem(ENABLED_KEY, "false");
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(SFX_ENABLED_EVENT));
  return true;
}

function sfxUrl(file: string): string {
  const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : "/";
  return `${base.endsWith("/") ? base : `${base}/`}sfx/${file}`;
}

function audioContext(): AudioContext | null {
  if (context) return context;
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof Ctor !== "function") return null;
  try {
    // Mix with the person's audio and respect the silent switch (Safari 17+).
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== "ambient") session.type = "ambient";
  } catch {
    // Older engines have no audio session; the default is fine.
  }
  try {
    context = new Ctor({ latencyHint: "interactive" });
    master = context.createGain();
    master.gain.value = MASTER_LEVEL;
    master.connect(context.destination);
  } catch {
    context = null;
    master = null;
  }
  return context;
}

function load(file: string): Promise<Loaded> {
  if (buffers.has(file)) return Promise.resolve(buffers.get(file) ?? null);
  const pending = loading.get(file);
  if (pending) return pending;
  const ctx = audioContext();
  if (!ctx || typeof fetch !== "function") return Promise.resolve(null);
  const promise = fetch(sfxUrl(file))
    .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
    .then(
      (data) =>
        new Promise<AudioBuffer>((resolve, reject) => {
          // The callback form works on every WebKit; the promise form is newer.
          const result = ctx.decodeAudioData(data, resolve, reject);
          if (result && typeof (result as Promise<AudioBuffer>).then === "function") {
            (result as Promise<AudioBuffer>).then(resolve, reject);
          }
        }),
    )
    .then(
      (buffer) => {
        buffers.set(file, buffer);
        return buffer as Loaded;
      },
      () => {
        // Transient load failures can retry on the next preload or play.
        return null;
      },
    )
    .finally(() => loading.delete(file));
  loading.set(file, promise);
  return promise;
}

/** Start loading the given cues so their first play is on time. */
export function preloadSfx(cues: readonly SfxCue[], force = false): void {
  if (!isSfxEnabled() && !force) return;
  for (const name of cues) void load(SFX_KIT[name].file);
}

/** Start loading one file the person chose, for a cue played with `file`. */
export function preloadSfxFile(file: string): void {
  void load(file);
}

/** Resume the audio engine on the first touch or key, as browsers require. */
export function installSfxUnlock(): void {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const unlock = () => {
    const ctx = context ?? (isSfxEnabled() ? audioContext() : null);
    if (ctx && ctx.state !== "running") void ctx.resume().catch(() => undefined);
  };
  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true });
  window.addEventListener("touchend", unlock, { capture: true, passive: true });
}

export interface CueOptions {
  /** Multiplies the kit level (1 = as designed). */
  gain?: number;
  /** Multiplies the kit rate; haptics stretch with it. */
  rate?: number;
  /** Wait this long before the sound and its haptics. */
  delayMs?: number;
  /** False plays the sound alone. */
  haptics?: boolean;
  /** Play even when You › Sound effects is off: for a sound the person turned on
   *  separately (Train › Rest timer sound). Still ambient and silent-switch aware. */
  force?: boolean;
  /** False plays the haptics alone, with no sound. */
  sound?: boolean;
  /** Play this file from `public/sfx/` in place of the kit's own. */
  file?: string;
}

function playSound(name: SfxCue, options: CueOptions): void {
  if (options.sound === false) return;
  if (!isSfxEnabled() && !options.force) return;
  if (typeof document !== "undefined" && document.hidden) return;
  const entry = SFX_KIT[name];
  const ctx = audioContext();
  if (!ctx || !master) return;
  const file = options.file ?? entry.file;
  const buffer = buffers.get(file);
  if (!buffer) {
    // Completion is time-sensitive. A cold decode should still ring on the first rest.
    if (name === "restBell") previewSfx(file, options.gain);
    else void load(file);
    return;
  }
  if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
  try {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = (entry.rate ?? 1) * (options.rate ?? 1);
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, entry.gain * (options.gain ?? 1)));
    source.connect(gain);
    gain.connect(master);
    source.start(ctx.currentTime + Math.max(0, options.delayMs ?? 0) / 1000);
  } catch {
    // Decorative: a failed play is silence.
  }
}

/** Play a file as soon as it is ready, for a sound the person is choosing.
 *  A newer preview stops this one, or keeps it from starting if it was still loading. */
export function previewSfx(file: string, level = 1): void {
  const mine: NonNullable<typeof preview> = {};
  const before = preview;
  preview = mine;
  try { before?.source?.stop(); } catch { /* It had already ended. */ }
  const ctx = audioContext();
  // Inside the tap, while the browser still allows it.
  if (ctx && ctx.state !== "running") void ctx.resume().catch(() => undefined);
  void load(file).then(buffer => {
    if (!buffer || !ctx || !master || preview !== mine || document.hidden) return;
    try {
      mine.source = ctx.createBufferSource();
      mine.source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = level;
      mine.source.connect(gain);
      gain.connect(master);
      mine.source.start();
    } catch {
      // The choice is still saved; a failed play is silence.
    }
  });
}

/** Play a cue: its sound (when sound is on) and its haptics, in sync. */
export function cue(name: SfxCue, options: CueOptions = {}): void {
  const entry = SFX_KIT[name];
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const gap = entry.minGapMs ?? 0;
  if (gap > 0 && now - (lastPlayed.get(name) ?? -Infinity) < gap) return;
  lastPlayed.set(name, now);

  playSound(name, options);

  if (options.haptics === false) return;
  const delay = Math.max(0, options.delayMs ?? 0);
  const stretch = 1 / ((entry.rate ?? 1) * (options.rate ?? 1));
  for (const { at, kind } of entry.haptics) {
    const wait = delay + at * stretch;
    if (wait < 8) {
      haptic(kind);
    } else {
      // Mark the tap now: the global tap buzz checks right after the click and
      // must see this haptic as already sent, or the tap buzzes twice.
      if (markHapticFired()) window.setTimeout(() => haptic(kind), wait);
    }
  }
}

/** Test hook: forget loaded files, gaps and the engine. */
export function resetSfxForTests(): void {
  buffers.clear();
  loading.clear();
  lastPlayed.clear();
  preview = null;
  context = null;
  master = null;
}
