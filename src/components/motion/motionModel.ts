/* First-meal celebration · Figma 113:3333. */

export type MikeMood = "smile" | "walk" | "thumbs-up" | "chill";
export type MikePose = "rest" | "smile" | "walk" | "thumbs-up" | "celebrate" | "chill";

export function normalizeMikePose(pose: MikePose = "rest"): MikeMood {
  if (pose === "celebrate" || pose === "thumbs-up") return "thumbs-up";
  if (pose === "walk") return "walk";
  if (pose === "chill") return "chill";
  return "smile";
}

export const MIKE_FLECK_LIFE_MS = 360;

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
}

/** The six paper flecks of the save celebration. Their rest orientations are
 *  the design matrices of 87:1801–87:1806; their positions are the framing
 *  of the saved-result frame. */
export const MIKE_FLECKS: MikeFleck[] = [
  { id: "1", color: "coral", x: 15, y: 20, w: 13, h: 5, rotate: -18 },
  { id: "2", color: "mint", x: 27, y: 9, w: 9, h: 9, rotate: 12 },
  { id: "3", color: "lime", x: 71, y: 11, w: 12, h: 5, rotate: -14 },
  { id: "4", color: "coral", x: 83, y: 33, w: 8, h: 8, rotate: 16 },
  { id: "5", color: "mint", x: 9, y: 57, w: 12, h: 5, rotate: -11 },
  { id: "6", color: "lime", x: 60, y: 82, w: 9, h: 9, rotate: 21 },
];