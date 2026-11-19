import { EM_DASH, MACRO_IDS, type MacroId, type MacroSplitRow } from "./macroTotalsModel";

/** The macro ring's geometry (docs/design/mike-daily-flow/README.md ·
 *  "Nutrients uses a two-page horizontal chart region of equal height").
 *
 *  The ring is drawn in its own coordinate system — a 320 × 250 box that the
 *  chart scales to whatever width it is given — so the ARCS and the OUTSIDE
 *  LABELS always describe the same geometry, at any screen width.
 *
 *  Two rules the layout has to keep:
 *   - the ring's centre stays EMPTY (the board has no text in it);
 *   - a label never overlaps another one and never leaves the box, so a
 *     small sector moves to a readable fallback position instead of
 *     colliding with its neighbour. */

/** The box the ring is drawn in. */
export const RING_VIEW_WIDTH = 320;
export const RING_VIEW_HEIGHT = 250;

/** The ring's centre and its band.
 *
 *  A 134 px ring whose inner radius is 0.76 of the outer one (a 16 px
 *  band), so the stroke sits on a radius of 59 px — the board's ring. */
export const RING_CENTER_X = 160;
export const RING_CENTER_Y = 112;
export const RING_RADIUS = 59;
export const RING_BAND = 16;

/** The outer edge of the band, and the radius the outside labels sit at. */
export const RING_OUTER = RING_RADIUS + RING_BAND / 2;
export const RING_LABEL_RADIUS = RING_OUTER + 22;

/** The hairline gap the board leaves between two valid sectors. */
export const SECTOR_GAP = 2;

/** The smallest angle two outside labels may keep between them. */
export const MIN_LABEL_SEPARATION = 62;

/** One macro's sector of the ring. */
export interface RingSector {
  id: MacroId;
  /** The exact share of macro calories, 0..100. */
  share: number;
  /** Where the sector starts, in degrees clockwise from twelve o'clock. */
  startAngle: number;
  /** The middle of the sector — where its label belongs. */
  midAngle: number;
  /** The arc's length along the ring, in the ring's own units. */
  length: number;
  /** Where the arc starts along the ring, in the ring's own units. */
  offset: number;
}

/** One label outside the ring. */
export interface RingLabel {
  id: MacroId;
  /** "Protein" */
  label: string;
  /** "31%", or an em dash when the share is unknown. */
  percentText: string;
  /** The exact share, or null when it is unknown. */
  percent: number | null;
  /** The label's centre, in the ring's coordinate system. */
  x: number;
  y: number;
  /** Which way the text grows from its anchor point. */
  anchor: "start" | "middle" | "end";
  /** True when the sector was too small to carry its own label. */
  fallback: boolean;
}

/** The three readable positions around the ring, in degrees clockwise from
 *  twelve o'clock: right, bottom, left. The board's own day lands exactly
 *  on them (protein right, carbs below, fat left). */
const FALLBACK_ANGLES = [90, 180, 270];

/** The sectors of the ring, in the macro order, from twelve o'clock. */
export function ringSectors(shares: Record<MacroId, number> | null): RingSector[] {
  if (!shares) return [];
  const circumference = 2 * Math.PI * RING_RADIUS;
  const sectors: RingSector[] = [];
  let consumed = 0;
  for (const id of MACRO_IDS) {
    const share = shares[id] ?? 0;
    const sweep = (share / 100) * 360;
    const length = (share / 100) * circumference;
    sectors.push({
      id,
      share,
      startAngle: consumed,
      midAngle: consumed + sweep / 2,
      length,
      offset: consumed * (circumference / 360),
    });
    consumed += sweep;
  }
  return sectors;
}

/** The smallest circular gap between the given angles, in degrees. */
export function smallestGap(angles: number[]): number {
  if (angles.length < 2) return 360;
  let smallest = 360;
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const b = angles[(i + 1) % angles.length];
    const gap = i === angles.length - 1 ? a + 360 - b : b - a;
    if (gap < smallest) smallest = gap;
  }
  return smallest;
}

/** The labels outside the ring.
 *
 *  Every label sits at the middle of its own sector, so it reads with the
 *  arc it belongs to. When two sectors are too close for that — a tiny
 *  sector next to a big one, or a sector with no share at all — the labels
 *  move to the three readable positions around the ring instead of
 *  overlapping, and the largest sector keeps the position nearest its own. */
export function ringLabels(sectors: RingSector[], rows: MacroSplitRow[]): RingLabel[] {
  if (sectors.length === 0) return [];
  const aligned = smallestGap(sectors.map((sector) => sector.midAngle)) >= MIN_LABEL_SEPARATION;
  if (aligned) {
    return sectors.map((sector) => labelAt(sector, rows, sector.midAngle, false));
  }

  // The fallback: the three readable positions, the biggest sector first.
  const order = [...sectors].sort((a, b) => b.share - a.share);
  const taken = new Set<number>();
  const labels: RingLabel[] = [];
  for (const sector of order) {
    const free = FALLBACK_ANGLES.map((_, index) => index).filter((index) => !taken.has(index));
    if (free.length === 0) break;
    let best = free[0];
    for (const index of free) {
      const distance = angleDistance(FALLBACK_ANGLES[index], sector.midAngle);
      if (distance < angleDistance(FALLBACK_ANGLES[best], sector.midAngle)) best = index;
    }
    taken.add(best);
    labels.push(labelAt(sector, rows, FALLBACK_ANGLES[best], FALLBACK_ANGLES[best] !== sector.midAngle));
  }
  return labels;
}

/** The smallest distance between two angles, in degrees (0..180). */
export function angleDistance(a: number, b: number): number {
  const raw = Math.abs(((a - b) % 360 + 360) % 360);
  return raw > 180 ? 360 - raw : raw;
}

/** One label, placed at an angle around the ring. */
function labelAt(sector: RingSector, rows: MacroSplitRow[], angle: number, fallback: boolean): RingLabel {
  const row = rows.find((candidate) => candidate.id === sector.id);
  const radians = (angle * Math.PI) / 180;
  const x = RING_CENTER_X + RING_LABEL_RADIUS * Math.sin(radians);
  const y = RING_CENTER_Y - RING_LABEL_RADIUS * Math.cos(radians);
  return {
    id: sector.id,
    label: row?.label ?? sector.id,
    percentText: row?.shareText ?? EM_DASH,
    percent: row?.sharePercent ?? null,
    x,
    y,
    anchor: anchorFor(angle),
    fallback,
  };
}

/** Which way the text grows from its anchor point: to the right of the
 *  ring on the right half, to the left on the left half, and centred
 *  above or below it. */
function anchorFor(angle: number): "start" | "middle" | "end" {
  const sin = Math.sin((angle * Math.PI) / 180);
  if (sin > 0.2) return "start";
  if (sin < -0.2) return "end";
  return "middle";
}
