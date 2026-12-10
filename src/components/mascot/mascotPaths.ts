import type { MascotWorld } from "./mascotWorld";
import { inflate, intersects, MARGIN, type Platform, type Rect } from "./platforms";

export interface Point { x: number; y: number }
export interface Perch extends Point { platform: Platform }

export const ART_BOX = 67;
export const FEET_IN_BOX = 96.4 / 107.1 * ART_BOX;
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
});
export const at = (p: Platform, x = (p.x1 + p.x2) / 2): Perch => ({
  platform: p, x: Math.max(p.x1, Math.min(p.x2, x)), y: p.y,
});

export const footprint = ({ x, y }: Point): Rect => ({ x: x - 18, y: y - 40, w: 36, h: 40 });

export function clearAt(p: Point, world: MascotWorld, box = footprint(p)): boolean {
  return !world.keepouts.some((k) => intersects(box, inflate(k, MARGIN)));
}

/** Intersect the centre's swept segment with each rectangle expanded by the
 * asymmetric footprint. Test complete segments, including between keyframes. */
export function clearPath(a: Point, b: Point, world: MascotWorld): boolean {
  return !world.keepouts.some((rect) => {
    const r = inflate(rect, MARGIN);
    const axis = (from: number, to: number, min: number, max: number) => {
      if (from === to) return from > min && from < max ? [-Infinity, Infinity] : [Infinity, -Infinity];
      const entry = (min - from) / (to - from);
      const exit = (max - from) / (to - from);
      return [Math.min(entry, exit), Math.max(entry, exit)];
    };
    const [x1, x2] = axis(a.x, b.x, r.x - 18, r.x + r.w + 18);
    const [y1, y2] = axis(a.y, b.y, r.y, r.y + r.h + 40);
    return Math.max(x1, y1, 0) < Math.min(x2, y2, 1);
  });
}

export function hopPath(a: Point, b: Point, world: MascotWorld, heights = [24, 16, 8]): Point[] | null {
  if (Math.abs(a.x - b.x) > 120 || Math.abs(a.y - b.y) > 90) return null;
  for (const height of heights) {
    const points = Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      const p = lerp(a, b, t);
      return { x: p.x, y: p.y - 4 * height * t * (1 - t) };
    });
    if (points.slice(1).every((p, i) => clearPath(points[i], p, world))) return points;
  }
  return null;
}

export function perches(world: MascotWorld, origin?: Point): Perch[] {
  return world.platforms.map((p) => at(p, origin?.x)).filter((p) =>
    p.y - 40 >= world.insets.top && p.y < world.viewport.h - world.insets.bottom && clearAt(p, world));
}

export function nearest(perches: Perch[], point: Point): Perch | undefined {
  return perches.reduce<Perch | undefined>((best, p) =>
    !best || distance(p, point) < distance(best, point) ? p : best, undefined);
}

export function homePerch(world: MascotWorld): Perch | undefined {
  return perches(world).find((p) => p.platform.kind === "home");
}

export function edge(point: Point, world: MascotWorld, side?: -1 | 1): Point {
  const right = side ? side === 1 : point.x > world.viewport.w / 2;
  return { x: right ? world.viewport.w + ART_BOX : -ART_BOX, y: point.y };
}

export function peekPoint(world: MascotWorld): Point {
  const { x, y } = world.edgePeek;
  const peek = { x: x + 1, y };
  for (const offset of [0, -22, 22, -44, 44, -66, 66]) {
    const p = { ...peek, y: y + offset };
    if (clearAt(p, world)) return p;
  }
  return { ...peek, x: x + ART_BOX };
}

/** Safe visible travel on either end of an edge transit. The body fades before
 * a blocked section and keeps moving out/in behind that section at zero alpha. */
export function visibleEdgePoint(a: Point, b: Point, world: MascotWorld): Point {
  if (clearPath(a, b, world)) return b;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const midpoint = (lo + hi) / 2;
    if (clearPath(a, lerp(a, b, midpoint), world)) lo = midpoint;
    else hi = midpoint;
  }
  return lerp(a, b, lo);
}


export interface RouteLeg { to: Point; kind: "walk" | "hop" }

/** Connect card edges through reachable landings before using an edge transit.
 * A route joins the measured feet lines; hops are checked over their full arc. */
export function routeAcrossPerches(from: Point, to: Point, world: MascotWorld): RouteLeg[] | null {
  if (!clearAt(from, world) || !clearAt(to, world)) return null;
  const kind = (a: Point, b: Point): RouteLeg["kind"] | null => {
    if (Math.abs(a.y - b.y) < 2 && clearPath(a, b, world)) return "walk";
    return hopPath(a, b, world) ? "hop" : null;
  };
  const direct = kind(from, to);
  if (direct) return [{ to, kind: direct }];

  // Sample the middle of each clear run and the points aligned with the
  // departure and destination. Collapse adjacent measurements of one edge.
  const nodes: Point[] = [];
  for (const { platform } of perches(world)) {
    for (const candidate of [at(platform), at(platform, from.x), at(platform, to.x)]) {
      if (distance(candidate, from) < 8 || distance(candidate, to) < 8 ||
          nodes.some((p) => distance(candidate, p) < 10)) continue;
      if (clearAt(candidate, world)) nodes.push(candidate);
    }
  }

  const visited = new Set<Point>();
  const queue: { point: Point; legs: RouteLeg[] }[] = [{ point: from, legs: [] }];
  for (const { point, legs } of queue) {
    const arrival = legs.length ? kind(point, to) : null;
    if (arrival) return [...legs, { to, kind: arrival }];
    if (legs.length >= 3) continue;
    for (const next of nodes) {
      if (visited.has(next) || Math.abs(next.x - point.x) > 220 || Math.abs(next.y - point.y) > 90) continue;
      const connection = kind(point, next);
      if (!connection) continue;
      visited.add(next);
      queue.push({ point: next, legs: [...legs, { to: next, kind: connection }] });
    }
  }
  return null;
}
