/** The Today score ring's flat geometry and its segment order, kept in a module
 *  with no imports so the first-launch welcome can draw the same ring without
 *  pulling in the diary model, the 3D ring or three.js. DiaryNutrientPreview
 *  re-exports `segmentPath`, so the Today ring and the welcome ring can never
 *  drift apart. */

import type { NutrientId } from "../data/nutrients";

export const RING_SIZE = 174;
export const RING_CENTER = RING_SIZE / 2;
export const RING_RADIUS = 76;
export const SEGMENT_GAP_DEG = 3;
/** The stroke width of one segment, in the ring's own 174-unit space. */
export const RING_STROKE = 13;

/** A point on the ring's centre line, `degrees` clockwise from 3 o'clock (SVG's
 *  own zero), so 12 o'clock is -90. */
export function polar(degrees: number): { x: number; y: number } {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: RING_CENTER + RING_RADIUS * Math.cos(radians),
    y: RING_CENTER + RING_RADIUS * Math.sin(radians),
  };
}

/** A clockwise arc on the ring's centre line between two `polar` angles. */
export function arcPath(startDeg: number, endDeg: number): string {
  const from = polar(startDeg);
  const to = polar(endDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M${from.x.toFixed(2)} ${from.y.toFixed(2)} A${RING_RADIUS} ${RING_RADIUS} 0 ${large} 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
}

/** The clockwise arc of segment `index` out of `count`, starting at 12 o'clock. */
export function segmentPath(index: number, count: number): string {
  const step = 360 / count;
  const start = -90 + index * step + SEGMENT_GAP_DEG / 2;
  return arcPath(start, start + step - SEGMENT_GAP_DEG);
}

/** The 28 scored micronutrients, in the order the Today ring draws them
 *  clockwise from 12 o'clock: the vitamins and choline, then the minerals,
 *  each in the registry's order (TABLE_NUTRIENTS without fiber and sodium).
 *  tests/r35-onboarding-and-nutrients-tutorial.test.tsx pins this list to SCORE_NUTRIENT_IDS. */
export const RING_NUTRIENT_ORDER: readonly NutrientId[] = [
  "vitaminA",
  "vitaminC",
  "vitaminD",
  "vitaminE",
  "vitaminK",
  "thiamin",
  "riboflavin",
  "niacin",
  "vitaminB6",
  "folateDfe",
  "vitaminB12",
  "pantothenicAcid",
  "biotin",
  "choline",
  "calcium",
  "phosphorus",
  "magnesium",
  "iron",
  "zinc",
  "potassium",
  "copper",
  "manganese",
  "selenium",
  "iodine",
  "fluoride",
  "chloride",
  "molybdenum",
  "chromium",
];
