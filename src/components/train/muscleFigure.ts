import type { MuscleGroup } from "../../lib/train/types";
import { FIGURE_PATHS, FIGURE_MUSCLES } from "./Muscles";

/* Build 158 · the muscle map's figures. Built from Train's approved front and
 * back vector layers (Muscles.tsx), cut into one SVG shape per muscle, with a
 * female variant made by reshaping the same drawing: narrower shoulders, a
 * defined waist and wider hips. Every point moves with the same warp, so the
 * muscles stay inside the outline. */

export type FigureBody = "male" | "female";
export const FIGURE_W = 122;
export const FIGURE_H = 250;
const MID = 61;

export interface FigureShape {
  key: string;
  /** 0 front, 1 back. */
  side: 0 | 1;
  d: string;
  /** Null for the outline and the non-muscle plates (knees). */
  muscle: MuscleGroup | null;
  body: boolean;
  /** Centre of the shape's bounding box, for the stagger order. */
  cx: number;
  cy: number;
}

type Point = [number, number];
type Segment = { cmd: "M" | "L" | "C" | "Z"; pts: Point[] };

/** Absolute M/L/H/V/C/Z paths only (all the approved layers use). */
function parse(d: string): Segment[][] {
  const tokens = d.match(/[MLHVCZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  const subpaths: Segment[][] = [];
  let current: Segment[] = [];
  let cursor: Point = [0, 0];
  let i = 0;
  let cmd = "";
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++].toUpperCase();
    switch (cmd) {
      case "M":
        if (current.length) subpaths.push(current);
        cursor = [num(), num()];
        current = [{ cmd: "M", pts: [cursor] }];
        cmd = "L";
        break;
      case "L":
        cursor = [num(), num()];
        current.push({ cmd: "L", pts: [cursor] });
        break;
      case "H":
        cursor = [num(), cursor[1]];
        current.push({ cmd: "L", pts: [cursor] });
        break;
      case "V":
        cursor = [cursor[0], num()];
        current.push({ cmd: "L", pts: [cursor] });
        break;
      case "C": {
        const pts: Point[] = [[num(), num()], [num(), num()], [num(), num()]];
        cursor = pts[2];
        current.push({ cmd: "C", pts });
        break;
      }
      case "Z":
        current.push({ cmd: "Z", pts: [] });
        cmd = "";
        break;
      default:
        i += 1;
    }
  }
  if (current.length) subpaths.push(current);
  return subpaths;
}

function print(segments: Segment[]): string {
  return segments
    .map((s) => s.cmd + s.pts.map(([x, y]) => `${round(x)} ${round(y)}`).join(" "))
    .join("");
}

function round(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** Horizontal scale about the centre line, by height: [y, factor] keys. */
const FEMALE_WARP: readonly Point[] = [
  [0, 0.93],
  [30, 0.93],
  [42, 0.88],
  [70, 0.9],
  [98, 0.88],
  [122, 1.06],
  [150, 1.05],
  [185, 1.0],
  [250, 0.98],
];

function factorAt(y: number): number {
  const keys = FEMALE_WARP;
  if (y <= keys[0][0]) return keys[0][1];
  for (let k = 1; k < keys.length; k++) {
    const [y1, f1] = keys[k];
    if (y <= y1) {
      const [y0, f0] = keys[k - 1];
      const t = (y - y0) / (y1 - y0);
      // Smoothstep between keys, so the outline bends instead of kinking.
      const s = t * t * (3 - 2 * t);
      return f0 + (f1 - f0) * s;
    }
  }
  return keys[keys.length - 1][1];
}

function warp(segments: Segment[], body: FigureBody): Segment[] {
  if (body === "male") return segments;
  return segments.map((s) => ({
    cmd: s.cmd,
    pts: s.pts.map(([x, y]) => [MID + (x - MID) * factorAt(y), y] as Point),
  }));
}

function bounds(segments: Segment[]): { cx: number; cy: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segments) for (const [x, y] of s.pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

/** A forearm sits in the same approved layer as the calves: tell them apart by height. */
function muscleOfPiece(base: MuscleGroup | null, layer: number, cy: number): MuscleGroup | null {
  if (layer === 1) return cy < 140 ? "forearms" : "calves";
  return base;
}

const cache = new Map<FigureBody, FigureShape[]>();

export function figureShapes(body: FigureBody): FigureShape[] {
  const hit = cache.get(body);
  if (hit) return hit;
  const shapes: FigureShape[] = [];
  FIGURE_PATHS.forEach((paths, sideIndex) => {
    const side = sideIndex as 0 | 1;
    paths.forEach((d, j) => {
      const layer = j % 10;
      const base = FIGURE_MUSCLES[sideIndex][layer];
      const isBody = layer === 0;
      // The outline stays whole; muscle layers split into one shape per muscle.
      const pieces = isBody ? [parse(d).flat()] : parse(d);
      pieces.forEach((piece, k) => {
        const warped = warp(piece, body);
        const { cx, cy } = bounds(warped);
        shapes.push({
          key: `${side}-${j}-${k}`,
          side,
          d: print(warped),
          muscle: isBody ? null : muscleOfPiece(base, layer, cy),
          body: isBody,
          cx,
          cy,
        });
      });
    });
  });
  cache.set(body, shapes);
  return shapes;
}

/** The figure matching the profile; men's proportions when no sex is set. */
export function figureBodyFor(sex: string | null | undefined): FigureBody {
  return sex === "female" ? "female" : "male";
}
