/* FLIP planning for a list whose rows change order (MTG-98).
 *
 * The caller measures every row's offset inside the list after each commit, keyed by a
 * stable id. A row that was on screen before and after, and moved, plays from its old
 * offset back to rest, so a food the frequency ranking lifts to the top glides there
 * instead of jumping. New rows simply appear. A reshuffle that moves most of the list
 * (a different query) is left alone: many rows sliding at once reads as noise. */

export const ROW_MOVE_MS = 360;
const MIN_MOVE_PX = 1;
const MAX_MOVE_PX = 900;
const MAX_MOVING_ROWS = 14;

/** Rows to animate, as [id, offset from where it was to where it is now]. */
export function planRowMoves(previous: ReadonlyMap<string, number>, next: ReadonlyMap<string, number>): Array<[string, number]> {
  if (previous.size === 0) return [];
  const moves: Array<[string, number]> = [];
  for (const [id, after] of next) {
    const before = previous.get(id);
    if (before == null) continue;
    const dy = before - after;
    if (Math.abs(dy) >= MIN_MOVE_PX && Math.abs(dy) <= MAX_MOVE_PX) moves.push([id, dy]);
  }
  return moves.length > MAX_MOVING_ROWS ? [] : moves;
}
