// Batch 2, cluster grains-asian-snacks: rice-bowl, flatbread, pancake, croissant, pasta-long, pasta-short,
// noodle-bowl, sushi, dumpling, chips, popcorn, granola-bar.
// Usage: node qa/food-icons-batch2/draw-grains-asian-snacks.mjs
// Colours come only from the shared palette. A body is outlined only when it is pale (rice bowl, naan, dumpling,
// plate, popcorn kernels); a non-pale food takes a darker fill tone instead of an edge.
import { C, PALETTE, svg, path, circle, ellipse, rect, line, edged, group, rot, blob, writeIcons, f, W } from "./lib.mjs";

const P = Object.assign({}, ...Object.values(PALETTE));

/** n scallops around an ellipse, as n quadratic curves (outward bulge, valleys at the joins). */
const scallop = (cx, cy, rx, ry, n = 8, startDeg = 0, bulge = 1.2) => {
  const pt = (t, k = 1) => `${f(cx + rx * k * Math.cos(t))} ${f(cy + ry * k * Math.sin(t))}`;
  const a0 = (startDeg * Math.PI) / 180, step = (Math.PI * 2) / n;
  let d = `M${pt(a0)}`;
  for (let i = 0; i < n; i++) d += `Q${pt(a0 + step * (i + 0.5), bulge)} ${pt(a0 + step * (i + 1))}`;
  return d + "Z";
};

/** The side of the shared bowl (a cubic) between two heights, as a closed band across the bowl. */
const bowlBand = (yTop, yBot) => {
  const L = [[4.5, 15], [4.5, 22.5], [9.5, 27.5], [16, 27.5]];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const split = ([a, b, c, d], t) => {
    const ab = lerp(a, b, t), bc = lerp(b, c, t), cd = lerp(c, d, t), abc = lerp(ab, bc, t), bcd = lerp(bc, cd, t), m = lerp(abc, bcd, t);
    return [[a, ab, abc, m], [m, bcd, cd, d]];
  };
  const at = (y) => { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const t = (lo + hi) / 2; const [, , , m] = split(L, t)[0]; if (m[1] < y) lo = t; else hi = t; } return lo; };
  const [t0, t1] = [at(yTop), at(yBot)];
  const seg = split(split(L, t0)[1], (t1 - t0) / (1 - t0))[0]; // the piece of the left side from yTop to yBot
  const mir = (p) => [32 - p[0], p[1]];
  const fm = (p) => `${f(p[0])} ${f(p[1])}`;
  const r = seg.map(mir);
  return `M${fm(seg[0])}C${fm(seg[1])} ${fm(seg[2])} ${fm(seg[3])}L${fm(r[3])}C${fm(r[2])} ${fm(r[1])} ${fm(r[0])}Z`;
};

/** A point of a shape drawn at the origin, placed by rotate then translate. */
const place = (cx, cy, deg, s = 1) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  return ([x, y]) => [cx + s * (x * c - y * sn), cy + s * (x * sn + y * c)];
};
/** A rotated ellipse as a path (exact edges, so the visual box is measured true). */
const rell = (cx, cy, rx, ry, deg, fill) => {
  const a = (deg * Math.PI) / 180, dx = rx * Math.cos(a), dy = rx * Math.sin(a);
  return path(`M${f(cx - dx)} ${f(cy - dy)}A${rx} ${ry} ${deg} 1 0 ${f(cx + dx)} ${f(cy + dy)}A${rx} ${ry} ${deg} 1 0 ${f(cx - dx)} ${f(cy - dy)}Z`, fill);
};
const pstr = ([x, y]) => `${f(x)} ${f(y)}`;

/** Penne tubes: angled cuts at both ends, a visible open end, two ridges. Returns the three compound parts. */
const penne = (specs) => {
  const body = [], open = [], ridge = [];
  for (const [cx, cy, deg, s] of specs) {
    const T = place(cx, cy, deg, s);
    body.push(`M${[[-5, -3.4], [9, -3.4], [5, 3.4], [-9, 3.4]].map((p) => pstr(T(p))).join("L")}Z`);
    // the open end: an ellipse on the right cut face, major axis along the cut
    const a = T([7 + 1.9, -3.8]), b = T([7 - 1.9, 3.8]);
    const cutDeg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    const rx = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
    open.push(`M${pstr(a)}A${f(rx)} ${f(1.5 * s)} ${f(cutDeg)} 1 0 ${pstr(b)}A${f(rx)} ${f(1.5 * s)} ${f(cutDeg)} 1 0 ${pstr(a)}Z`);
    ridge.push(`M${pstr(T([-5.6, 0]))}L${pstr(T([1.8, 0]))}`);
  }
  return { body: body.join(""), open: open.join(""), ridge: ridge.join("") };
};
const PEN = penne([[13.2, 8.8, -9, 0.95], [18.4, 16, 7, 0.95], [13.2, 23.2, -7, 0.95]]);

// Popcorn box stripes: linear interpolation along a tapered box.
const boxX = (side, y) => (side === 0 ? 7 + 2 * ((y - 15) / 13) : 25 - 2 * ((y - 15) / 13));
const boxStripe = (f0, f1) => {
  const at = (fr, y) => f(boxX(0, y) + (boxX(1, y) - boxX(0, y)) * fr);
  return `M${at(f0, 15)} 15L${at(f1, 15)} 15L${at(f1, 28)} 28L${at(f0, 28)} 28Z`;
};

const BOWL = "M4.5 15C4.5 22.5 9.5 27.5 16 27.5C22.5 27.5 27.5 22.5 27.5 15Z";

// One chip: its darker underside (the same scalloped disc, lower) then the gold face.
const chipDisc = (cx, cy) => [
  path(scallop(cx, cy + 2.3, 11.2, 4.7, 8, 22.5), P.goldD),
  path(scallop(cx, cy, 11.2, 4.7, 8, 22.5), P.gold),
];

const ICONS = {
  // Cream bowl with a blue band round it, a white rice dome with grain marks.
  "food-grains-rice-bowl": svg(
    path("M7 16C7 8.4 11 5.5 16 5.5C21 5.5 25 8.4 25 16Z", P.white, { stroke: P.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    path(BOWL, P.cream, { stroke: P.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    path(bowlBand(18.2, 22), P.blue, { stroke: P.blue, "stroke-width": W, "stroke-linejoin": "round" }),
    line("M11.5 9.8L12.8 10.8M16.6 8.4L17.5 9.6M19.8 11.4L21 12.2M13.4 13.2L14.8 13.8M17.8 13.6L19 13", P.stoneMid),
  ),

  // Naan: a teardrop tilted about 20 degrees, pale dough with a soft edge, char spots and blisters.
  "food-grains-flatbread": svg(group(rot(20),
    path("M16 4.4C19.2 8.4 25.4 12.6 25.4 19C25.4 24.4 21.4 27.6 16 27.6C10.6 27.6 6.6 24.4 6.6 19C6.6 12.6 12.8 8.4 16 4.4Z", P.tanL, { stroke: P.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    blob([[13, 17.4, 1.7], [19.6, 21.6, 1.5], [14.6, 24, 1.3]], P.tan),
    blob([[17.2, 15, 1.1], [11.6, 21.4, 1], [18.6, 25.2, 0.9]], P.brownMid),
  )),

  // Three pancakes in a stack, syrup, butter pat.
  "food-grains-pancake": svg(
    rect(5, 21.2, 22, 6, 3, P.tanD),
    rect(5, 16.4, 22, 6, 3, P.tan),
    rect(5, 11.6, 22, 6, 3, P.tanD),
    ellipse(16, 12.8, 11, 3.8, P.tan),
    path("M8.6 12.6C8.6 10.6 11.8 9.6 16 9.6C20.2 9.6 23.4 10.6 23.4 12.6C23.4 14 22 14.6 21 14.4V17.8C21 19.2 18.8 19.2 18.8 17.8V15.2C17.8 15.4 14.2 15.4 13 15.2V16.6C13 17.8 10.8 17.8 10.8 16.6V14.4C9.4 14.2 8.6 13.6 8.6 12.6Z", P.brownMid),
    rect(13.4, 6.4, 5.2, 4, 1, P.gold, { transform: rot(-8, 16, 8.4) }),
  ),

  // Croissant: five fat segments along a crescent.
  "food-grains-croissant": svg(
    rell(7.4, 21.2, 4.5, 3.4, 112, P.brownMid),
    rell(24.6, 21.2, 4.5, 3.4, 68, P.brownMid),
    rell(10.6, 15.2, 6.8, 5.4, 128, P.tanD),
    rell(21.4, 15.2, 6.8, 5.4, 52, P.tanD),
    ellipse(16, 13.6, 6, 8, P.tan),
    line("M12 8.2C10.8 11.4 11 15 12.6 18.2M20 8.2C21.2 11.4 21 15 19.4 18.2", P.brownMid),
  ),

  // Long pasta: a twirled nest of strands on a pale plate with tomato sauce and a basil leaf. Pasta has no outline.
  "food-pasta-pasta-long": svg(
    ellipse(16, 21, 12.1, 6.5, P.paper, { stroke: P.stoneMid, "stroke-width": W }),
    path("M16 6.6C22.6 6.6 26.4 10 26.4 14.4C26.4 18.8 22.6 21.8 16 21.8C9.4 21.8 5.6 18.8 5.6 14.4C5.6 10 9.4 6.6 16 6.6Z", P.tan),
    line("M16.4 14C18 14.2 18 16.4 16 16.6C13.4 16.8 12 14.4 13 12C14.2 9.2 18.4 9 20.6 11.4C22.6 13.6 22 17.4 19 19.2M9.4 15.6C9.6 18 11.6 19.6 14 20", P.brownMid),
    circle(16, 11.8, 3, P.red),
    path("M17.6 9.4C19.4 7.2 22.2 7.4 22.8 9.2C21.2 11 19 10.8 17.6 9.4Z", P.leafMid),
  ),

  // Short pasta: three penne, angled cuts, open ends and ridges. No outline.
  "food-pasta-pasta-short": svg(
    path(PEN.body, P.tan),
    path(PEN.open, P.brownMid),
    line(PEN.ridge, P.tanL),
  ),

  // Noodle bowl: red-orange bowl, amber broth, noodle mound, chopsticks.
  "food-pasta-noodle-bowl": svg(
    path(BOWL, P.orangeMid),
    ellipse(16, 15, 11.5, 4, P.goldD),
    path("M8.4 15C8.4 8.6 11.6 6.4 16 6.4C20.4 6.4 23.6 8.6 23.6 15C23.6 17 20.4 18 16 18C11.6 18 8.4 17 8.4 15Z", P.tan),
    line("M11 11.6C12.4 10.2 13.8 12.8 15.2 11.4C16.6 10 18 12.6 19.4 11.2M10.6 14.8C12 13.4 13.4 16 14.8 14.6C16.2 13.2 17.6 15.8 19 14.4C20 13.6 20.8 14.2 21.6 14.2", P.brownMid),
    line("M19 9.6L25.6 4.4M21.6 11.2L27.4 6.6", P.brownMid),
  ),

  // Nigiri, front view: pale rice block with a salmon slab draped over it.
  "food-sushi-sushi": svg(
    rect(4.5, 14.5, 23, 12, 5.5, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    path("M3.5 14.8C3.5 10.4 9.5 8.6 16 8.6C22.5 8.6 28.5 10.4 28.5 14.8C28.5 18 26.4 18.6 24.6 17.6C20.6 15.6 11.4 15.6 7.4 17.6C5.6 18.6 3.5 18 3.5 14.8Z", C.coral),
    line("M10 10.6L11.6 14.6M16 9.8V14.2M22 10.6L20.4 14.6", C.coralL),
  ),

  // Dumpling: a half-moon with a crimped, pleated top edge. Pale dough keeps its soft edge.
  "food-sushi-dumpling": svg(group(rot(-8),
    path("M4.5 18.4C6 23.2 10.4 26.6 16 26.6C21.6 26.6 26 23.2 27.5 18.4C27.6 16.2 27 14.6 25.8 13.2A2.2 2.2 0 0 0 22 12A2.2 2.2 0 0 0 18.2 11.4A2.2 2.2 0 0 0 13.8 11.4A2.2 2.2 0 0 0 10 12A2.2 2.2 0 0 0 6.2 13.2C5 14.6 4.4 16.2 4.5 18.4Z", P.cream, { stroke: P.stoneMid, "stroke-width": W, "stroke-linejoin": "round" }),
    line("M22 12L20.8 15M18.2 11.4L17.8 14.6M13.8 11.4L14.2 14.6M10 12L11.2 15", P.stoneMid),
  )),

  // Chips: three stacked wavy discs, eight scallops each, one ridge arc and a darker underside.
  "food-snacks-chips": svg(
    ...chipDisc(16.6, 21.2),
    ...chipDisc(15.4, 14.6),
    ...chipDisc(16.4, 8.2),
    line("M11 7.6Q16.4 4.4 21.8 7.6M11 14.6Q15.4 12 20 14.6M11.6 21.2Q16.6 18.6 21.4 21.2", P.brownMid),
  ),

  // Popcorn in a red-and-white striped box. The box has no outline; only the pale kernels carry an edge.
  "food-snacks-popcorn": svg(
    path("M7 15L25 15L23 28L9 28Z", P.red),
    path(`${boxStripe(0.2, 0.4)} ${boxStripe(0.6, 0.8)}`, P.cream),
    circle(10.5, 11.8, 3.8, P.cream, { stroke: P.stoneMid, "stroke-width": W }),
    circle(21.5, 11.6, 3.8, P.cream, { stroke: P.stoneMid, "stroke-width": W }),
    circle(16, 8.4, 4.2, P.cream, { stroke: P.stoneMid, "stroke-width": W }),
    circle(15.6, 12.8, 3.6, P.cream, { stroke: P.stoneMid, "stroke-width": W }),
    blob([[9.6, 11.6, 1], [22.4, 12.2, 1], [15.4, 7.4, 1], [16.4, 13.6, 0.9]], P.tan),
  ),

  // Granola bar half out of a green wrapper, oat chunks and a chocolate drizzle.
  "food-snacks-granola-bar": svg(group("translate(1.2 1.6) scale(0.9) rotate(-24 16 16)",
    rect(12, 9.6, 17.5, 12.8, 3, P.tan),
    path("M16 12.6A1.8 1.4 0 1 0 19.6 12.6A1.8 1.4 0 1 0 16 12.6ZM22 18.8A1.8 1.4 0 1 0 25.6 18.8A1.8 1.4 0 1 0 22 18.8ZM16.6 18A1.6 1.3 0 1 0 19.8 18A1.6 1.3 0 1 0 16.6 18ZM23.4 12.4A1.5 1.2 0 1 0 26.4 12.4A1.5 1.2 0 1 0 23.4 12.4Z", P.tanL),
    line("M17 15.8L19.6 14.6L21.4 16.4L24 15L26.4 16.2", P.choc),
    path("M4.8 9.6L16 9.6L14.4 11.4L16 13.2L14.4 15L16 16.8L14.4 18.6L16 20.4L16 22.4L4.8 22.4L3 20.6L4.8 19L3 17.4L4.8 15.8L3 14.2L4.8 12.6L3 11Z", P.leafMid),
    line("M7.6 13.6V18.4", P.leafL),
  )),
};

writeIcons(ICONS);
