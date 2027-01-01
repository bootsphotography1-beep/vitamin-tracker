/* Ordered dither. A tone between 0 and 1 becomes cells that are either on or off, by comparing it with a fixed matrix. */

/** The 4 x 4 Bayer matrix as thresholds between 0 and 1, row by row. */
const BAYER = Float32Array.from([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], (v) => (v + 0.5) / 16);

/** Is a cell of this tone on? */
export const isOn = (tone: number, x: number, y: number): boolean => tone > BAYER[(y % 4) * 4 + x % 4]!;

/** Mike's S-curve, cubic-bezier(0.65, 0, 0.35, 1), for what CSS cannot animate. */
export function sCurve(time: number): number {
  const x = Math.min(1, Math.max(0, time));
  if (x === 0 || x === 1) return x;
  let low = 0, high = 1, t = x;
  for (let i = 0; i < 24; i++) {
    const at = 3 * (1 - t) * (1 - t) * t * 0.65 + 3 * (1 - t) * t * t * 0.35 + t * t * t;
    if (at < x) low = t; else high = t;
    t = (low + high) / 2;
  }
  return 3 * (1 - t) * t * t + t * t * t;
}

/** One arrival. dither.css times the weight line and the workout picture to match. */
export const REVEAL_MS = 420;

/** How far a cell has arrived: the front crosses left to right and is itself a soft edge a third of the width wide. */
export function arrived(across: number, eased: number): number {
  const soft = 0.34;
  return Math.min(1, Math.max(0, (eased * (1 + soft) - across) / soft));
}

/** Tone under a line at `depth` (0 on the line, 1 on the floor): five flat steps, each an exact level of the matrix, so the
 *  edges between them are clean. */
const STEPS = [10, 7, 5, 3, 1] as const;
export const stepTone = (depth: number): number => STEPS[Math.min(STEPS.length - 1, Math.floor(depth * STEPS.length))]! / 16;
