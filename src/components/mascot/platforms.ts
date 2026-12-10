/**
 * Where the buddy may stand. Pure geometry: rects in, platforms out (spec section 6.3).
 * A platform is a horizontal strip with at least CLEARANCE of free height above the feet and a
 * width of at least MIN_WIDTH once the keep-outs (each inflated by MARGIN) are removed.
 */
export interface Rect { x: number; y: number; w: number; h: number }

export const CLEARANCE = 44;
export const MIN_WIDTH = 48;
export const MARGIN = 6;
/** The buddy's collision footprint while it walks (36 wide, 40 tall) before the margin. */
export const FOOT_W = 36;

export type PlatformKind = "home" | "card" | "floor";

export interface Platform {
  id: string;
  kind: PlatformKind;
  /** Feet line (y) and the walkable x interval [x1, x2] for the buddy's centre. */
  y: number;
  x1: number;
  x2: number;
}

export interface PlatformInput {
  viewport: { w: number; h: number };
  insets: { top: number; bottom: number };
  /** Everything the buddy must never cover (interactive, numbers, text, chrome). */
  keepouts: Rect[];
  /** Card rects: their top bands are candidate feet lines. */
  cards: Rect[];
  /** The header's home slot. */
  home: Rect | null;
  /** The glass tab pill and + button band along the bottom (chrome the floor sits above). */
  chromeTop: number | null;
}

export function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m };
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Free x intervals along a feet line, for a body box [y - CLEARANCE, y]. */
export function freeIntervals(y: number, lo: number, hi: number, keepouts: Rect[]): [number, number][] {
  const blockers = keepouts
    .map((k) => inflate(k, MARGIN))
    .filter((k) => k.y < y && k.y + k.h > y - CLEARANCE)
    .map((k) => [k.x, k.x + k.w] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cursor = lo;
  for (const [a, b] of blockers) {
    if (a > cursor) out.push([cursor, Math.min(a, hi)]);
    cursor = Math.max(cursor, b);
    if (cursor >= hi) break;
  }
  if (cursor < hi) out.push([cursor, hi]);
  return out.filter(([a, b]) => b - a >= MIN_WIDTH);
}

export function buildPlatforms(input: PlatformInput): Platform[] {
  const { viewport, insets, keepouts, cards, home, chromeTop } = input;
  const platforms: Platform[] = [];
  const lo = 8 + FOOT_W / 2;
  const hi = viewport.w - 8 - FOOT_W / 2;
  const topLimit = insets.top + CLEARANCE;
  const bottomLimit = (chromeTop ?? viewport.h - insets.bottom) - 8;

  if (home) {
    platforms.push({ id: "home", kind: "home", y: home.y + home.h - 4, x1: home.x + home.w / 2, x2: home.x + home.w / 2 });
  }

  const seen = new Set<string>();
  const addLine = (y: number, kind: PlatformKind, tag: string, left = lo, right = hi) => {
    if (y < topLimit || y > bottomLimit) return;
    freeIntervals(y, Math.max(lo, left), Math.min(hi, right), keepouts).forEach(([a, b], i) => {
      const x1 = Math.max(lo, a + FOOT_W / 2), x2 = Math.min(hi, b - FOOT_W / 2);
      if (x2 - x1 < 0) return;
      const key = `${Math.round(y)}:${Math.round(a)}:${Math.round(b)}`;
      if (seen.has(key)) return;
      seen.add(key);
      platforms.push({ id: `${tag}-${i}`, kind, y, x1, x2 });
    });
  };

  cards.forEach((c, ci) => {
    // Prefer the actual card edge; nearby clear bands give dense cards alternate landings.
    [0, -2, -8, 6, 14, 22].forEach((d) => addLine(c.y + d, "card", `c${ci}-${d}`, c.x, c.x + c.w));
  });
  // A floor along the bottom when the content ends above the chrome.
  addLine(bottomLimit, "floor", "floor");
  return platforms;
}

export function nearestPlatform(platforms: Platform[], px: number, py: number, exclude?: Platform): Platform | null {
  let best: Platform | null = null;
  let bestD = Infinity;
  for (const p of platforms) {
    if (exclude && p.id === exclude.id) continue;
    const x = Math.min(p.x2, Math.max(p.x1, px));
    const d = Math.hypot(x - px, p.y - py);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

/** True when a buddy with centre x and feet y would cover a keep-out. */
export function coversKeepout(x: number, y: number, keepouts: Rect[]): boolean {
  const body: Rect = { x: x - FOOT_W / 2, y: y - 40, w: FOOT_W, h: 40 };
  return keepouts.some((k) => intersects(body, inflate(k, MARGIN)));
}
