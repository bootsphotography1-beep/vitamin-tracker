/**
 * Rest timer logic (Fin's change 5). Pure functions so the countdown, its
 * audio cues and the end haptic are testable without a clock.
 *
 * Cues: a soft tick at 3, 2 and 1 seconds left, then a bell when rest is up.
 * Sound follows Train settings › Rest timer sound. On iOS the foreground
 * chime ducks music and plays even with the silent switch on. The end
 * haptic always plays (Reduce Motion aside).
 */
export type RestCue = "tick" | "bell";

/** Seconds left, rounded up, never negative. */
export function secondsLeft(endAt: number, now: number): number {
  return Math.max(0, Math.ceil((endAt - now) / 1000));
}

/** Share of the rest still to go, 1 → 0. */
export function restProgress(endAt: number, seconds: number, now: number): number {
  if (seconds <= 0) return 0;
  return Math.max(0, Math.min(1, (endAt - now) / (seconds * 1000)));
}

/**
 * The cue due between two readings of the clock, or null. `before` and
 * `after` are milliseconds left at the previous and current tick. Crossing
 * 3, 2 or 1 s gives a tick; reaching 0 gives the bell. A jump over several
 * marks (the app was hidden) plays only the last one, and the bell plays only
 * within 1.5 s of the end, so returning from the background never rings late.
 */
export function restCue(before: number, after: number): RestCue | null {
  if (before <= 0 || after >= before) return null;
  // The bell is for a rest that just ended. Back from the background long
  // after the end (more than 1.5 s late), stay quiet: no stale bell or burst.
  if (after <= 0) return after >= -1500 ? "bell" : null;
  for (const mark of [1000, 2000, 3000]) if (before > mark && after <= mark) return "tick";
  return null;
}

export interface RestTimer { id: string; endAt: number; seconds: number }

export function startRest(id: string, seconds: number, now: number): RestTimer | undefined {
  return seconds > 0 ? { id, seconds, endAt: now + seconds * 1000 } : undefined;
}

/** One tap on the running rest takes off or adds this much. */
export const REST_STEP = 15;
/** The longest rest the length field accepts (59:59), and what the native alert can schedule. */
export const REST_MAX = 3599;

/**
 * Moves the end of a running rest. The full length moves with it, so the ring keeps
 * its proportion. Undefined when nothing is left: the rest is over. Only this rest
 * changes; the row keeps its planned length.
 */
export function adjustRest(timer: RestTimer, delta: number, now: number): RestTimer | undefined {
  if (timer.endAt <= now) return undefined;
  const endAt = Math.min(now + REST_MAX * 1000, timer.endAt + delta * 1000);
  if (endAt <= now) return undefined;
  // At the ceiling only part of the step fits. Keep the original start time
  // for the progress ring and Live Activity, even across repeated taps.
  const moved = (endAt - timer.endAt) / 1000;
  return { ...timer, endAt, seconds: Math.max(secondsLeft(endAt, now), timer.seconds + moved) };
}
