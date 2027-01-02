/** Draws the still dithered illustrations for a blank workout or day, light and dark, at 2x and 3x.
 *
 *    node qa/dither/art.mjs [outDir=src/assets/dither]
 *    node qa/dither/art.mjs src/assets/today-food food
 *
 *  Each object is a small ray-marched solid made here from spheres, cylinders and tori. Nothing is read from the app's
 *  exercise models. A tone per cell goes through a Bayer matrix, so every cell is ink, accent or clear, and the PNG is a
 *  two-bit palette file. Cells are whole points, so at 2x and 3x a cell is a whole number of pixels and nothing is resampled. */
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const out = process.argv[2] ?? "src/assets/dither";
mkdirSync(out, { recursive: true });

/* ---- ordered dither, as in src/components/dither/bayer.ts ---- */
const bayer = (n) => {
  let m = [[0]];
  for (let size = 1; size < n; size *= 2) {
    const next = Array.from({ length: size * 2 }, () => []);
    for (let y = 0; y < size * 2; y++) for (let x = 0; x < size * 2; x++) next[y][x] = 4 * m[y % size][x % size] + [[0, 2], [3, 1]][y < size ? 0 : 1][x < size ? 0 : 1];
    m = next;
  }
  return m;
};
const threshold = (m, x, y) => (m[y % m.length][x % m.length] + 0.5) / (m.length * m.length);

/* ---- vectors and solids ---- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.hypot(...a), norm = (a) => mul(a, 1 / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** A cylinder along x with rounded edges. */
const rod = (p, x, half, r, round = 0.02) => { const d = Math.hypot(p[1], p[2]) - r + round, e = Math.abs(p[0] - x) - half + round; return Math.min(Math.max(d, e), 0) + Math.hypot(Math.max(d, 0), Math.max(e, 0)) - round; };
/** A hexagonal head along x. */
const hex = (p, x, half, r, round = 0.05) => {
  let y = Math.abs(p[1]), z = Math.abs(p[2]); const k = [-0.8660254, 0.5];
  const d2 = 2 * Math.min(k[0] * z + k[1] * y, 0); z -= d2 * k[0]; y -= d2 * k[1];
  const inner = r - round, face = Math.hypot(z - Math.min(Math.max(z, -0.57735 * inner), 0.57735 * inner), y - inner) * Math.sign(y - inner), e = Math.abs(p[0] - x) - half + round;
  return Math.min(Math.max(face, e), 0) + Math.hypot(Math.max(face, 0), Math.max(e, 0)) - round;
};
const smooth = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const nearest = (...parts) => parts.reduce((a, b) => (b[0] < a[0] ? b : a));

/** [distance, part]. A part number separates pieces for the seam lines; `accent` parts print in the accent ink. */
const OBJECTS = {
  /** A hex dumbbell. */
  dumbbell: {
    eye: [2.5, 1.75, 3.9], look: [0, 0, 0], zoom: 2.72, floor: -0.62, w: 208, h: 136, cell: 1, matrix: 8,
    map: (p) => nearest([hex(p, -1.02, 0.36, 0.6), 1], [hex(p, 1.02, 0.36, 0.6), 2], [rod(p, 0, 0.72, 0.15 + 0.035 * Math.cos(p[0] * 2.6), 0.02), 3], [rod(p, -0.62, 0.06, 0.25), 4], [rod(p, 0.62, 0.06, 0.25), 5]),
  },
  /** A kettlebell, one band in the training accent. */
  kettlebell: {
    eye: [1.5, 1.15, 4.4], look: [0, 0.28, 0], zoom: 2.1, floor: -0.82, w: 176, h: 152, cell: 2, matrix: 4, accent: 2,
    map: (p) => {
      const ball = Math.max(len(p) - 0.9, -0.82 - p[1]), q = [p[0], p[1] - 1.02, p[2]];
      const wide = [Math.abs(q[0]) - Math.min(Math.max(Math.abs(q[0]), 0), 0.1), q[1]];
      const handle = Math.hypot(Math.hypot(wide[0], wide[1]) - 0.42, q[2]) - 0.135;
      const body = smooth(ball, handle, 0.16);
      return [body, Math.abs(p[1] + 0.02) < 0.15 ? 2 : 1];
    },
  },
  /** A loaded barbell end: big plate, small plate, collar and sleeve. */
  barbell: {
    eye: [3.3, 1.35, 3.1], look: [-0.18, -0.06, 0], zoom: 3.1, floor: -1.04, w: 232, h: 152, cell: 1, matrix: 4, flat: true,
    map: (p) => nearest([Math.max(rod(p, -0.32, 0.14, 1.02, 0.05), -(rod(p, -0.14, 0.07, 0.8, 0.02))), 1], [rod(p, 0.0, 0.1, 0.7, 0.04), 2], [rod(p, 0.22, 0.09, 0.27, 0.03), 3], [rod(p, 0.66, 0.62, 0.13, 0.02), 4], [rod(p, -1.1, 0.8, 0.085, 0.01), 5]),
  },
};
// Fine, like the dumbbell. All three sit on the same baseline and share a leaf.
const fruit = { eye: [0.8, 1.1, 5], look: [0, 0.25, 0], zoom: 2.95, floor: -0.91, w: 168, h: 120, cell: 1, matrix: 8, accent: 3 };
const leaf = (x, y, z) => [Math.hypot((x + y * 0.55) / 2.5, (y - x * 0.55) * 1.2, z) - 0.18, 3];
const FOOD = {
  apple: { ...fruit, map: ([x,y,z]) => {
    const r = Math.hypot(x,z);
    const body = Math.hypot(r - 0.28, y + 0.06 - r * 0.19) - 0.85;
    return nearest([body, 1], [Math.hypot(x + 0.22 * (y - 0.65), Math.max(0, Math.abs(y - 0.95) - 0.32), z) - 0.055, 2], leaf(x - 0.33, y - 1.21, z));
  }},
  pear: { ...fruit, map: ([x,y,z]) => {
    const body = smooth(Math.hypot(x, y + 0.08, z) - 0.83, Math.hypot(x, y - 0.64, z) - 0.48, 0.42);
    return nearest([body, 1], [Math.hypot(x - 0.25 * (y - 1), Math.max(0, Math.abs(y - 1.17) - 0.24), z) - 0.045, 2], leaf(-x - 0.31, y - 1.38, z));
  }},
  cherries: { ...fruit, map: ([x,y,z]) => {
    const stem = (side) => Math.hypot(x - (0.21 + (side * 0.62 - 0.21) * (1 - (y + 0.06) / 1.32) ** 2), Math.max(0, Math.abs(y - 0.6) - 0.66), z + side * 0.22 * (1 - y / 1.26)) - 0.038;
    return nearest([Math.hypot(x + 0.62,y + 0.25,z - 0.22) - 0.66, 1], [Math.hypot(x - 0.62,y + 0.25,z + 0.22) - 0.66, 2], [Math.min(stem(1),stem(-1)), 4], leaf(x - 0.57, 1.1 - y, z));
  }},
};
const LIGHT = norm([-0.35, 0.95, 0.6]), FILL = norm([0.9, 0.15, 0.35]);

/** Tone 0 (dark) to 1 (lit), the part hit, its depth, and how deep the floor shadow is. */
function scene(o) {
  const forward = norm(sub(o.look, o.eye)), right = norm(cross(forward, [0, 1, 0])), up = cross(right, forward);
  const cols = o.w / o.cell, rows = o.h / o.cell, unit = 2 * o.zoom / o.h, far = len(sub(o.look, o.eye));
  const march = (from, dir, limit) => { let t = 0; for (let i = 0; i < 140 && t < limit; i++) { const [d, part] = o.map(add(from, mul(dir, t))); if (d < 0.0015) return { t, part }; t += d * 0.8; } return null; };
  const normal = (p) => { const e = 0.002, d = (v) => o.map(add(p, v))[0] - o.map(sub(p, v))[0]; return norm([d([e, 0, 0]), d([0, e, 0]), d([0, 0, e])]); };
  const at = (px, py) => {
    // Orthographic: a product drawing, no perspective to fight the grid.
    const from = add(sub(o.look, mul(forward, far)), add(mul(right, (px - o.w / 2) * unit * 0.5), mul(up, (o.h / 2 - py) * unit * 0.5)));
    const hit = march(from, forward, far * 2.5);
    if (!hit) {
      const t = (o.floor - from[1]) / forward[1], g = add(from, mul(forward, t));
      // Contact shadow: how close the solid is above this point of the floor.
      let near = 1; for (let h = 0.02; h < 0.9; h += 0.06) near = Math.min(near, Math.max(0, o.map([g[0], o.floor + h, g[2]])[0]) / (0.16 + h * 0.55));
      // It thins out before the picture ends, so no edge is ever cut.
      const edge = Math.min(1, Math.max(0, Math.min(px, o.w - px) / 26), Math.max(0, (o.h - py) / 14));
      return { part: 0, depth: 99, tone: 1, shadow: Math.max(0, 1 - near) * edge };
    }
    const p = add(from, mul(forward, hit.t)), n = normal(p);
    const open = (() => { let s = 0; for (let i = 1; i <= 4; i++) { const r = 0.09 * i; s += Math.max(0, r - o.map(add(p, mul(n, r)))[0]) / 2 ** i; } return Math.max(0, 1 - 2.6 * s); })();
    const lit = march(add(p, mul(n, 0.02)), LIGHT, 4) ? 0.15 : 1, shine = Math.max(0, dot(norm(sub(LIGHT, forward)), n)) ** 26;
    return { part: hit.part, depth: hit.t, tone: Math.min(1, open * (0.1 + 0.72 * Math.max(0, dot(n, LIGHT)) * lit + 0.2 * Math.max(0, dot(n, FILL))) + 0.3 * shine * lit), shadow: 0 };
  };
  const cells = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const s = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([a, b]) => at((x + a) * o.cell, (y + b) * o.cell)), mid = s[0];
    cells.push({ part: mid.part, depth: mid.depth, tone: s.reduce((n, c) => n + c.tone, 0) / 4, shadow: s.reduce((n, c) => n + c.shadow, 0) / 4 });
  }
  return { cols, rows, cells };
}

/** 0 clear, 1 ink, 2 accent. In the dark the ink is light, so lit faces are dense; on white the ink is dark, so shade is. */
function print(o, { cols, rows, cells }, dark) {
  const m = bayer(o.matrix), get = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? { part: 0, depth: 99 } : cells[y * cols + x]);
  return cells.map((c, i) => {
    const x = i % cols, y = (i - x) / cols, t = threshold(m, x, y);
    if (!c.part) return !dark && c.shadow * 0.62 > t ? 1 : dark && c.shadow * 0.2 > t ? 1 : 0;
    const ink = o.accent === c.part ? 2 : 1, around = [get(x - 1, y), get(x + 1, y), get(x, y - 1), get(x, y + 1)];
    // The outline is always drawn, so the shape never rests on the pattern alone.
    if (around.some((n) => !n.part)) return ink;
    let tone = dark ? c.tone : 1 - c.tone;
    // Pieces are parted by a seam: ink on a clear face, clear on a solid one.
    if (around.some((n) => n.part !== c.part && n.depth > c.depth + 0.001)) return tone > 0.62 ? 0 : ink;
    // `flat` keeps faces plain: clear where it is lit, solid in shade, and dither only where one turns into the other.
    if (o.flat) tone = Math.min(1, Math.max(0, (tone - 0.34) / 0.34));
    else tone = dark ? 0.04 + tone * 1.02 : tone * 0.94 - 0.03;
    // The accent keeps enough cells to read as a colour on white too.
    if (ink === 2) tone = Math.max(tone, 0.55);
    return tone > t ? ink : 0;
  });
}

/* ---- two-bit palette PNG ---- */
const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4); head.writeUInt32BE(data.length); tail.writeUInt32BE(crc(body)); return Buffer.concat([head, body, tail]); };
function png(px, cols, rows, scale, colours) {
  const w = cols * scale, h = rows * scale, stride = Math.ceil(w / 4), raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (stride + 1) + 1 + (x >> 2)] |= px[Math.floor(y / scale) * cols + Math.floor(x / scale)] << (6 - 2 * (x & 3));
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([2, 3, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("PLTE", Buffer.from([0, 0, 0, ...colours.flat()])), chunk("tRNS", Buffer.from([0, 255, 255])), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const INK = { dark: [[0xec, 0xe8, 0xe2], [0x39, 0xcb, 0x86]], light: [[0x1c, 0x1c, 0x1e], [0x0d, 0x76, 0x45]] };
for (const [id, o] of Object.entries(process.argv[3] === "food" ? FOOD : OBJECTS)) {
  const drawn = scene(o);
  for (const theme of ["dark", "light"]) {
    const px = print(o, drawn, theme === "dark");
    for (const dpr of [2, 3]) { const file = png(px, drawn.cols, drawn.rows, o.cell * dpr, INK[theme]); writeFileSync(`${out}/${id}-${theme}@${dpr}x.png`, file); if (dpr === 3) console.log(id, theme, drawn.cols + "x" + drawn.rows, file.length + " bytes"); }
  }
}
