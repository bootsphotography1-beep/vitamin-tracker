import { MACRO_IDS, type MacroId } from "./macroTotalsModel";

export const RING_VIEW_WIDTH = 180;
export const RING_VIEW_HEIGHT = 180;
export const RING_CENTER_X = RING_VIEW_WIDTH / 2;
export const RING_CENTER_Y = RING_VIEW_HEIGHT / 2;
export const RING_RADIUS = 59;
export const RING_BAND = 16;
export const SECTOR_GAP = 2;

interface RingSector {
  id: MacroId;
  length: number;
  offset: number;
}

/** The sectors of the ring, clockwise from twelve o'clock. */
export function ringSectors(shares: Record<MacroId, number> | null): RingSector[] {
  if (!shares) return [];
  const circumference = 2 * Math.PI * RING_RADIUS;
  let offset = 0;
  return MACRO_IDS.map((id) => {
    const length = ((shares[id] ?? 0) / 100) * circumference;
    const sector = { id, length, offset };
    offset += length;
    return sector;
  });
}
