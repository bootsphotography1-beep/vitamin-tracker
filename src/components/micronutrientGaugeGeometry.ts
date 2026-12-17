/** The Today score gauge (Mike v7, frame 04): a 270 degree arc, open at the bottom,
 *  about 88 pt across with a 6 pt stroke and butt ends. Each group (vitamins,
 *  minerals, electrolytes) is one flat continuous arc; the part not yet covered
 *  is the grey track. Pure geometry, shared by the gauge, the nutrient map hop
 *  and the log-to-ring animation. */

import { RING_NUTRIENT_ORDER } from "./micronutrientRingGeometry";
import { toneOf, type MicroTone } from "../lib/v7Micros";
import type { NutrientId } from "../data/nutrients";

export const GAUGE_SIZE = 88;
/** 6 pt, as drawn in the run 18 frames: the arcs are a thin line, not a band (it had read thick at 10). */
export const GAUGE_STROKE = 6;
export const GAUGE_RADIUS = (GAUGE_SIZE - GAUGE_STROKE) / 2;
/** SVG angles run clockwise from 3 o'clock, so 135 is bottom left and 405 (= 45) is bottom right. */
export const GAUGE_START_DEG = 135;
export const GAUGE_SWEEP_DEG = 270;
/** The gap between two group arcs. */
export const GAUGE_GROUP_GAP_DEG = 3;

/** Left to right around the gauge. */
export const GAUGE_GROUP_ORDER: readonly MicroTone[] = ["vitamin", "mineral", "electrolyte"];

/** A gauge's drawing: the v7 270 degree arc, or the Today "one glance" full ring. */
export interface GaugeShape {
  id: "gauge" | "ring";
  size: number;
  stroke: number;
  startDeg: number;
  sweepDeg: number;
  gapDeg: number;
  /** A closed ring also leaves a gap where the last group meets the first. */
  closed: boolean;
}

export const GAUGE_SHAPE: GaugeShape = {
  id: "gauge",
  size: GAUGE_SIZE,
  stroke: GAUGE_STROKE,
  startDeg: GAUGE_START_DEG,
  sweepDeg: GAUGE_SWEEP_DEG,
  gapDeg: GAUGE_GROUP_GAP_DEG,
  closed: false,
};

/** Today "one glance" (Figma 308:7089): a 78 pt ring with a 6 pt stroke. Vitamins start
 *  just right of 12 o'clock and run clockwise, then minerals, then electrolytes, each as
 *  wide as its share of the targets, with a small gap (about 3 pt) between groups. */
const RING_GAP_DEG = 4.6;
export const RING_SHAPE: GaugeShape = {
  id: "ring",
  size: 78,
  stroke: 6,
  startDeg: -90 + RING_GAP_DEG / 2,
  sweepDeg: 360,
  gapDeg: RING_GAP_DEG,
  closed: true,
};

export const gaugeRadius = (shape: GaugeShape): number => (shape.size - shape.stroke) / 2;

export interface GaugeArc {
  group: MicroTone;
  startDeg: number;
  endDeg: number;
  /** Segment indexes (in the ring's own order) that belong to this group, in order. */
  members: number[];
}

/** Lay the groups out around the gauge, each as wide as its share of the nutrients. */
export function gaugeLayout(groups: readonly MicroTone[], shape: GaugeShape = GAUGE_SHAPE): GaugeArc[] {
  const present = GAUGE_GROUP_ORDER.filter((g) => groups.includes(g));
  const total = groups.length || 1;
  const gaps = shape.closed ? present.length : Math.max(0, present.length - 1);
  const usable = shape.sweepDeg - shape.gapDeg * gaps;
  let cursor = shape.startDeg;
  return present.map((group) => {
    const members = groups.flatMap((g, i) => (g === group ? [i] : []));
    const span = (usable * members.length) / total;
    const arc = { group, startDeg: cursor, endDeg: cursor + span, members };
    cursor += span + shape.gapDeg;
    return arc;
  });
}

/** The default layout: one arc per group over the 28 scored micronutrients, in the ring's order. */
export const DEFAULT_GAUGE_GROUPS: readonly MicroTone[] = RING_NUTRIENT_ORDER.map((id: NutrientId) => toneOf(id));

export function polarPoint(deg: number, radius = GAUGE_RADIUS, size = GAUGE_SIZE): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  const c = size / 2;
  return { x: c + radius * Math.cos(a), y: c + radius * Math.sin(a) };
}

/** A clockwise arc on the gauge's centre line. */
export function gaugeArcPath(startDeg: number, endDeg: number, shape: GaugeShape = GAUGE_SHAPE): string {
  const radius = gaugeRadius(shape);
  const from = polarPoint(startDeg, radius, shape.size);
  const to = polarPoint(endDeg, radius, shape.size);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M${from.x.toFixed(2)} ${from.y.toFixed(2)} A${radius} ${radius} 0 ${large} 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
}

/** Where segment `index` sits on the gauge: the middle of its slot inside its group's arc. */
export function gaugeSegmentAngle(index: number, groups: readonly MicroTone[] = DEFAULT_GAUGE_GROUPS, shape: GaugeShape = GAUGE_SHAPE): number {
  const arcs = gaugeLayout(groups, shape);
  const arc = arcs.find((a) => a.members.includes(index)) ?? arcs[0];
  const slot = Math.max(0, arc.members.indexOf(index));
  return arc.startDeg + ((arc.endDeg - arc.startDeg) * (slot + 0.5)) / arc.members.length;
}

/** The covered share (0..1) of a group: the mean coverage of its nutrients. */
export function groupFill(coverages: readonly number[], groups: readonly MicroTone[], group: MicroTone): number {
  const own = coverages.filter((_, i) => groups[i] === group);
  if (own.length === 0) return 0;
  return own.reduce((sum, c) => sum + Math.min(1, Math.max(0, Number.isFinite(c) ? c : 0)), 0) / own.length;
}

/** The shape a score stage draws, from its `data-gauge-shape` attribute. */
export function gaugeShapeOf(stage: Element | null | undefined): GaugeShape {
  return stage?.getAttribute("data-gauge-shape") === "ring" ? RING_SHAPE : GAUGE_SHAPE;
}
