/* Mike · motion constants (docs/design/mike-motion/README.md + the Figma
 * motion export). Pure data and helpers only: no React, no DOM.
 *
 * Every number here is traceable to the verified export:
 *   - walk travel and bob  87:1693 / 87:1899
 *   - alternate legs/lean  87:1694–87:1696 / 87:1900–87:1902
 *   - save bounce          87:1800 / 87:2055
 *   - paper flecks         87:1801–87:1806 / 87:2056–87:2061
 *   - save confirmation    87:1991, 87:2016
 *
 * The export describes the source timelines as LOOPS. The app runs ONE
 * iteration per eligible event, so every timeline below is a single pass. */

export type MikePose = "rest" | "walk" | "celebrate";

/** The export's timeline length. The meaningful motion happens in the first
 *  1.46 s (the walk settles) or 750 ms (the flecks are gone); the tail holds
 *  the rest pose. */
export const MIKE_TIMELINE_MS = 2000;

/** Walk travel: 286 px left of rest, settled at 1.36 s. */
export const MIKE_WALK_TRAVEL_PX = 286;
/** The mascot's box on the 390 px design (the visible artwork is 214 px wide
 *  inside a 500-unit art board whose artwork spans 392 units). */
export const MIKE_WALK_FIGURE_PX = 273;
/** The travel as a fraction of the figure's width, so the stage and the
 *  character scale together on smaller screens. */
export const MIKE_WALK_TRAVEL_RATIO = MIKE_WALK_TRAVEL_PX / MIKE_WALK_FIGURE_PX;

/** The vertical bob amplitude (5 px on the design). */
export const MIKE_WALK_BOB_PX = 5;
export const MIKE_WALK_BOB_RATIO = MIKE_WALK_BOB_PX / MIKE_WALK_FIGURE_PX;

/** The leg swing: ±12° to ±14°, about 150 ms per alternating contact. */
export const MIKE_LEG_SWING_DEG = 12;
export const MIKE_LEG_SWING_FAR_DEG = 14;

/** The small horizontal travel of a stepping leg, in art-board units. */
export const MIKE_LEG_STEP_ART_UNITS = 5.5;

/** Save bounce: first apex at 140 ms, settled by 580 ms. */
export const MIKE_BOUNCE_APEX_MS = 140;
export const MIKE_BOUNCE_SETTLED_MS = 580;

/** The save confirmation enters over 320 ms (the counter pulse is 340 ms and
 *  belongs to the streak surface). */
export const MIKE_CONFIRM_IN_MS = 320;

/** The flecks: a discrete stagger from 30 ms, the last one gone by 750 ms. */
export const MIKE_FLECK_FIRST_MS = 30;
export const MIKE_FLECK_STEP_MS = 18;
export const MIKE_FLECK_LIFE_MS = 630;

export interface MikeFleck {
  id: string;
  color: "mint" | "lime" | "coral";
  /** Position inside the stage, in percent. */
  x: number;
  y: number;
  /** The fleck's size in px (the design is 350 px wide). */
  w: number;
  h: number;
  /** The fleck's rest rotation in the source design. */
  rotate: number;
  /** When the fleck starts, in ms. */
  delay: number;
}

/** The six paper flecks of the save celebration. Their rest orientations are
 *  the design matrices of 87:1801–87:1806; their positions are the framing
 *  of the saved-result frame. */
export const MIKE_FLECKS: MikeFleck[] = [
  { id: "1", color: "coral", x: 15, y: 20, w: 13, h: 5, rotate: -18, delay: 30 },
  { id: "2", color: "mint", x: 27, y: 9, w: 9, h: 9, rotate: 12, delay: 48 },
  { id: "3", color: "lime", x: 71, y: 11, w: 12, h: 5, rotate: -14, delay: 66 },
  { id: "4", color: "coral", x: 83, y: 33, w: 8, h: 8, rotate: 16, delay: 84 },
  { id: "5", color: "mint", x: 9, y: 57, w: 12, h: 5, rotate: -11, delay: 102 },
  { id: "6", color: "lime", x: 60, y: 82, w: 9, h: 9, rotate: 21, delay: 120 },
];

/** The delay of the n-th fleck (0 based): 30 ms, then 18 ms apart. */
export function fleckDelay(index: number): number {
  return MIKE_FLECK_FIRST_MS + index * MIKE_FLECK_STEP_MS;
}
