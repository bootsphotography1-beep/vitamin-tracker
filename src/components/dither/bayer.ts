/* Ordered dither. A tone between 0 and 1 becomes cells that are either on or off, by comparing it with a fixed matrix. */

export type MatrixSize = 2 | 4 | 8;

/** The Bayer matrix as thresholds between 0 and 1, row by row. */
export function bayer(size: MatrixSize): Float32Array {
  let m = [[0]];
  for (let n = 1; n < size; n *= 2) {
    const half = m, step = n;
    m = Array.from({ length: n * 2 }, (_, y) => Array.from({ length: n * 2 }, (_, x) =>
      4 * half[y % step][x % step] + [[0, 2], [3, 1]][y < step ? 0 : 1][x < step ? 0 : 1]));
  }
  return Float32Array.from(m.flat(), (v) => (v + 0.5) / (size * size));
}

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

/** One arrival, inside the 300 to 450 ms the brief allows. */
export const REVEAL_MS = 420;

/** How far a cell has arrived: the front crosses left to right and is itself a soft edge a third of the width wide. */
export function arrived(across: number, eased: number): number {
  const soft = 0.34;
  return Math.min(1, Math.max(0, (eased * (1 + soft) - across) / soft));
}

/** Tone under the line at `depth` (0 on the line, 1 on the floor) and `below` (points under the line). */
export type Tone = (depth: number, below: number) => number;

/** A: one even fall from the line to nothing at the floor. */
export const fadeTone: Tone = (depth) => 0.66 * (1 - depth) ** 1.25;

/** B: five flat steps, each an exact level of a 4 x 4 matrix, so the edges between them are clean. */
const STEPS = [10, 7, 5, 3, 1] as const;
export const stepTone: Tone = (depth) => STEPS[Math.min(STEPS.length - 1, Math.floor(depth * STEPS.length))]! / 16;

/** C: only the strip that hugs the line. Everything under it stays clear. */
export const EDGE = 30;
export const edgeTone: Tone = (_depth, below) => (below >= EDGE ? 0 : 0.8 * (1 - below / EDGE) ** 1.5);
