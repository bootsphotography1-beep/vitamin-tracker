import { arcPath, RING_NUTRIENT_ORDER, segmentPath } from "../micronutrientRingGeometry";

/** The Welcome ring's flat geometry that the cold-start splash draws too, so
 *  the splash's track and its white head are the Welcome's own, not a copy.
 *  Imports nothing but the ring's geometry module (no nutrient names, no CSS),
 *  so the returning-user splash stays as light as it was. */

export const WELCOME_RING_COUNT = RING_NUTRIENT_ORDER.length;

/** The 28 segment paths, clockwise from 12 o'clock, in the ring's 174-unit space. */
export const WELCOME_RING_SEGMENT_PATHS: readonly string[] = Array.from(
  { length: WELCOME_RING_COUNT },
  (_, index) => segmentPath(index, WELCOME_RING_COUNT),
);

/** The sweep head: three overlapping arcs ending 3 degrees past 12 o'clock,
 *  brightest at the leading edge. */
export const WELCOME_HEAD_TAIL = [
  { start: -34, end: 3, opacity: 0.16 },
  { start: -17, end: 3, opacity: 0.32 },
  { start: -7, end: 3, opacity: 0.95 },
] as const;

/** Dark appearance only: a soft green glow under the head (the head arcs'
 *  leading stretch, blurred by WELCOME_HEAD_GLOW_BLUR units and drawn at
 *  WELCOME_HEAD_GLOW_OPACITY). Light never draws it. */
export const WELCOME_HEAD_GLOW = { start: -24, end: 3 } as const;
export const WELCOME_HEAD_GLOW_BLUR = 5;
export const WELCOME_HEAD_GLOW_OPACITY = 0.75;
export const WELCOME_HEAD_GLOW_PATH = arcPath(-90 + WELCOME_HEAD_GLOW.start, -90 + WELCOME_HEAD_GLOW.end);

export const WELCOME_HEAD_ARC_PATHS: readonly { d: string; opacity: number }[] = WELCOME_HEAD_TAIL.map((arc) => ({
  d: arcPath(-90 + arc.start, -90 + arc.end),
  opacity: arc.opacity,
}));
