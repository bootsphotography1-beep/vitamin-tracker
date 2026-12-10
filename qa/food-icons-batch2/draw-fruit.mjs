// Batch 2, fruit cluster: 12 icons into src/assets/v7/foods/.
// Usage: node qa/food-icons-batch2/draw-fruit.mjs
import { C, svg, path, circle, ellipse, rect, line, edged, group, rot, blob, writeIcons, W, f } from "./lib.mjs";

// New hues local to this cluster: base, light, mid/dark.
const H = {
  strawberry: "#E0405A",
  peachShade: "#FFC9A0", // light for the peach (coral base is C.coral, mid is C.coralMid)
  lemon: "#FFD54A", lemonMid: "#8A6A00", lemonL: "#FFF3B0",
  grape: "#7C5CBF", grapeD: "#5A3E9E", grapeL: "#B9A0F0",
  melon: "#F2556A", seed: "#3B2A1E",
  kiwi: "#8CC63F", kiwiL: "#E4F2B8",
  mango: "#FFB020", mangoBlush: "#E8553A",
  raisin: "#8C5238", raisinD: "#6B3B28", raisinL: "#C98B66",
  slate: "#5E6F7A",
};

/** A lumpy oval as one closed path (wrinkled dried fruit): k lumps, amplitude amp. */
const wobble = (cx, cy, rx, ry, deg, k, ph, amp) => {
  const n = 36, a = (deg * Math.PI) / 180, pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, r = 1 + amp * Math.sin(k * t + ph);
    const x = rx * r * Math.cos(t), y = ry * r * Math.sin(t);
    pts.push([cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);
  }
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
};

/** Straight hatch lines (direction dx, dy at spacing) clipped to an ellipse, as one path of segments. */
const hatch = (cx, cy, rx, ry, dx, dy, offsets) => {
  let d = "";
  for (const o of offsets) {
    // line through point (cx + o*(-dy), cy + o*dx) with direction (dx, dy), in ellipse-normalised space
    const px = (o * -dy) / rx, py = (o * dx) / ry, ux = dx / rx, uy = dy / ry;
    const A = ux * ux + uy * uy, B = 2 * (px * ux + py * uy), Cc = px * px + py * py - 1;
    const disc = B * B - 4 * A * Cc;
    if (disc <= 0) continue;
    const t1 = (-B - Math.sqrt(disc)) / (2 * A), t2 = (-B + Math.sqrt(disc)) / (2 * A);
    const x1 = cx + (px * rx) + t1 * dx, y1 = cy + (py * ry) + t1 * dy, x2 = cx + (px * rx) + t2 * dx, y2 = cy + (py * ry) + t2 * dy;
    d += `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`;
  }
  return d;
};

/** A teardrop seed (point at the top) at (cx, cy), tilted deg, length l, width w. Returns path data. */
const seedD = (cx, cy, deg, l, w) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const P = (x, y) => `${f(cx + x * c - y * s)} ${f(cy + x * s + y * c)}`;
  const h = l / 2;
  return `M${P(0, -h)}C${P(w * 0.2, -h * 0.4)} ${P(w * 0.5, 0)} ${P(w * 0.5, h * 0.45)}C${P(w * 0.5, h * 0.9)} ${P(w * 0.2, h)} ${P(0, h)}C${P(-w * 0.2, h)} ${P(-w * 0.5, h * 0.9)} ${P(-w * 0.5, h * 0.45)}C${P(-w * 0.5, 0)} ${P(-w * 0.2, -h * 0.4)} ${P(0, -h)}Z`;
};
/** Point (x, y) in a frame rotated by deg about (cx, cy). */
const at = (cx, cy, deg, x, y) => { const a = (deg * Math.PI) / 180; return `${f(cx + x * Math.cos(a) - y * Math.sin(a))} ${f(cy + x * Math.sin(a) + y * Math.cos(a))}`; };
/** A crease down the middle of an oval (apricot cleft), rotated deg. */
const crease = (cx, cy, ry, deg) => `M${at(cx, cy, deg, 0, -ry * 0.85)}C${at(cx, cy, deg, ry * 0.45, -ry * 0.35)} ${at(cx, cy, deg, ry * 0.45, ry * 0.35)} ${at(cx, cy, deg, 0, ry * 0.85)}`;
/** A short wrinkle on a raisin: two small arcs. */
const wrinkle = (cx, cy, deg) => `M${at(cx, cy, deg, -1.8, -1.3)}Q${at(cx, cy, deg, 0, -2)} ${at(cx, cy, deg, 1.8, -1.3)}M${at(cx, cy, deg, -1.8, 1.3)}Q${at(cx, cy, deg, 0, 2)} ${at(cx, cy, deg, 1.8, 1.3)}`;

const ICONS = {
  // Apple: red body with a dip at the top, brown stem, one green leaf, one pale highlight.
  "food-fruit-apple-pear": svg(
    path("M16 10.2C13 7.2 5.6 8.6 5.6 16.6C5.6 23 10 28.6 13.2 28.6C14.8 28.6 15.2 27.8 16 27.8C16.8 27.8 17.2 28.6 18.8 28.6C22 28.6 26.4 23 26.4 16.6C26.4 8.6 19 7.2 16 10.2Z", C.tomato),
    line("M16 10.4C16 8 16.6 6.2 17.6 4.6", C.brownMid),
    path("M18.4 7.8C18.4 4.4 21.4 3 25.4 3.4C25.4 7 22.6 9 18.4 7.8Z", C.leafMid),
    line("M9.4 15.2C9.8 13.4 10.8 12.2 12.2 11.6", C.coralL),
  ),

  // Lemon: pointed ends (a nipple at each tip), pale cut face with spokes, yellow rind with a deep gold edge. A leaf at one tip.
  "food-fruit-citrus-lemon": svg(
    group(rot(-24),
      edged("M2.8 16C4.6 15.2 5.6 14.4 6.6 12.4C8.6 8.4 12 7 16 7C20 7 23.4 8.4 25.4 12.4C26.4 14.4 27.4 15.2 29.2 16C27.4 16.8 26.4 17.6 25.4 19.6C23.4 23.6 20 25 16 25C12 25 8.6 23.6 6.6 19.6C5.6 17.6 4.6 16.8 2.8 16Z", H.lemon, H.lemonMid),
      ellipse(16, 16, 9.6, 6.2, H.lemonL),
      line("M7.4 16H24.6M16 16L10.4 11.6M16 16L21.6 11.6M16 16L10.4 20.4M16 16L21.6 20.4", C.gold),
    ),
    path("M23 6.6C23.6 3.8 26 2.8 28.4 3.4C28.2 6.2 26 7.6 23 6.6Z", C.leafMid),
  ),

  // Strawberry: conical heart, seeds, leafy star cap.
  "food-fruit-berries-red": svg(
    path("M16 29C12 27.6 5.4 21.6 5.6 14.4C5.8 10.6 8.6 9 11.6 9.6C13.4 10 14.6 10.6 16 10.6C17.4 10.6 18.6 10 20.4 9.6C23.4 9 26.2 10.6 26.4 14.4C26.6 21.6 20 27.6 16 29Z", H.strawberry),
    blob([[11, 15, 0.7], [16, 14.4, 0.7], [21, 15, 0.7], [13.4, 19.4, 0.7], [18.6, 19.4, 0.7], [10.6, 20.6, 0.7], [21.4, 20.6, 0.7], [16, 24, 0.7]], C.cream),
    edged("M5.8 10.6L10.6 9.2L11.8 6.4L14.6 8.6L16 5.6L17.4 8.6L20.2 6.4L21.4 9.2L26.2 10.6L21.2 12.8L16 13.4L10.8 12.8Z", C.leafMid, C.leafMid),
    line("M16 7.6V3.8", C.leafMid),
  ),

  // Grapes: a triangular bunch in two purples, light glints, brown stem and a leaf.
  "food-fruit-grape": svg(
    blob([[16, 12.4, 4.2], [12.4, 18.4, 4.2], [19.6, 18.4, 4.2], [16, 24.4, 4.2]], H.grapeD),
    blob([[9.4, 12.4, 4], [22.6, 12.4, 4], [8.8, 20.2, 0], [16, 18.6, 3.8], [16, 12.4, 0]].filter((c) => c[2] > 0), H.grape),
    blob([[10.6, 11, 0.9], [23.8, 11, 0.9], [17.2, 17.4, 0.9], [14.4, 23.4, 0.9]], H.grapeL),
    line("M16 8.4C16.2 6.6 16.6 5.4 17.4 4.4", C.brownMid),
    path("M17.6 7C17.4 4 20.6 2.8 25 3.4C25.4 7 22 8.8 17.6 7Z", C.leafMid),
  ),

  // Peach: round with a cleft down the front, a blush highlight and a leaf.
  "food-fruit-stone-fruit": svg(
    path("M16 9C8.6 7 4.8 12.4 5.2 18C5.6 24 10.6 28.6 16 28.6C21.4 28.6 26.4 24 26.8 18C27.2 12.4 23.4 7 16 9Z", C.coral),
    line("M16.4 10C14.2 14.6 14.6 21 17.4 27.2", C.coralMid),
    line("M8.8 15.6C9.2 13.8 10.2 12.6 11.8 12", H.peachShade),
    path("M16 8.6C16 4.6 19.4 2.6 24.4 3.2C24.6 7.4 20.8 9.8 16 8.6Z", C.leafMid),
  ),

  // Watermelon wedge: green rind, pale rind band, red flesh, four tilted teardrop seeds (no pair, no eyes).
  "food-fruit-melon": svg(
    path("M3.2 8H28.8C28.8 18 23.2 24 16 24C8.8 24 3.2 18 3.2 8Z", C.leafMid),
    path("M5 9.8H27C27 18.2 22.2 22.2 16 22.2C9.8 22.2 5 18.2 5 9.8Z", C.leafL),
    path("M6.4 9.8H25.6C25.6 17 21.6 20.6 16 20.6C10.4 20.6 6.4 17 6.4 9.8Z", H.melon),
    path([seedD(10.6, 13.4, 28, 3.6, 1.9), seedD(17.4, 12.4, -38, 3.6, 1.9), seedD(22, 15.8, 72, 3.6, 1.9), seedD(14.4, 17.6, 150, 3.6, 1.9)].join(""), H.seed),
  ),

  // Pineapple: oval body with a diamond lattice and a spiky crown.
  "food-fruit-pineapple": svg(
    ellipse(16, 19.4, 8, 9.4, C.gold),
    line(hatch(16, 19.4, 7, 8.4, 1, 1.15, [-12, -8, -4, 0, 4, 8, 12]) + hatch(16, 19.4, 7, 8.4, 1, -1.15, [-12, -8, -4, 0, 4, 8, 12]), "#C2531E"),
    edged("M10 11.4L11 6.6L13.8 9L16 4.4L18.2 9L21 6.6L22 11.4Z", C.leafMid, C.leafMid),
  ),

  // Mango: a plump tilted kidney (shallow dip on the shoulder), a red blush on the lower right, a stem and a leaf.
  "food-fruit-tropical": svg(group(`translate(0 1.4) ${rot(-24, 16, 16)}`,
    path("M3.6 17C3.6 11.8 8.6 9 14 9.6C16.6 9.9 17.6 11 20 10.6C24 10 28.4 12.6 28.4 17.2C28.4 22.2 22.6 25.4 16 25C9 24.6 3.6 22 3.6 17Z", H.mango),
    path("M28.4 17.2C28.4 22.2 22.6 25.4 16 25C13.4 24.8 11 24.2 9 23C15 23.4 20.6 21.4 23.4 17.4C24.6 15.6 24.8 13.4 24 11.4C26.8 12.6 28.4 14.6 28.4 17.2Z", C.red),
    line("M20 10.8C20 9.2 20.4 8 21 7", C.brownMid),
    path("M21 8.2C21 5.6 23.2 4.6 26 5C25.8 7.6 23.6 9 21 8.2Z", C.leafMid),
  )),

  // Kiwi half: hairy brown skin, green flesh, pale core with a ring of black seeds, radial streaks.
  "food-fruit-kiwi": svg(
    ellipse(16, 16, 12.8, 11.6, C.brownMid),
    ellipse(16, 16, 11.2, 10, H.kiwi),
    line("M16 16L7.4 12.6M16 16L24.6 12.6M16 16L7.4 19.4M16 16L24.6 19.4M16 16V7.6M16 16V24.4", H.kiwiL),
    ellipse(16, 16, 4.8, 4, H.kiwiL),
    blob([[16, 12.6, 0.7], [19.4, 14, 0.7], [19.4, 18, 0.7], [16, 19.4, 0.7], [12.6, 18, 0.7], [12.6, 14, 0.7]], H.seed),
  ),

  // Half coconut: brown husk bowl, white meat rim, hollow centre.
  "food-fruit-coconut": svg(
    path("M3.9 14.4C3.9 22.6 9.4 28.2 16 28.2C22.6 28.2 28.1 22.6 28.1 14.4Z", C.choc),
    ellipse(16, 14.4, 12.2, 6.4, C.cream, { stroke: C.stoneMid, "stroke-width": W }),
    ellipse(16, 14.8, 8.6, 3.8, C.tanL),
    line("M8 20.4L9 23M13 22.8V25.6M19 22.8V25.6M24 20.4L23 23", C.chocL),
  ),

  // Dried fruit: three amber apricot halves, each with a cleft, in a pile with three plump purple-brown raisins with pale wrinkles.
  "food-fruit-dried-fruit": svg(
    path([[9.8, 10, 6.2, 5.4, -22], [22.2, 10.2, 6, 5.2, 18], [16, 22, 6.6, 5.6, -8]].map(([x, y, rx, ry, d]) => wobble(x, y, rx, ry, d, 3, 0.4, 0.025)).join(""), "#D98A1E"),
    line([[9.8, 10, 5.4, -22], [22.2, 10.2, 5.2, 18], [16, 22, 5.6, -8]].map(([x, y, ry, d]) => crease(x, y, ry, d)).join(""), "#C2531E"),
    path([wobble(7.2, 22.8, 3.9, 3.2, 30, 5, 2.6, 0.07), wobble(24.8, 22.8, 3.9, 3.2, -25, 5, 1.7, 0.07)].join(""), "#8A3A44"),
    path(wobble(16, 15, 3.6, 2.9, 8, 5, 0.9, 0.07), C.choc),
    line([wrinkle(7.2, 22.8, 30), wrinkle(24.8, 22.8, -25), wrinkle(16, 15, 8)].join(""), C.tanL),
  ),

  // Fruit salad: a slate bowl heaped with an apple, an orange and a lime.
  "food-fruit-fruit-mixed": svg(
    circle(10.6, 13, 6.6, C.tomato),
    circle(21.6, 12.6, 6.4, C.orange),
    circle(16, 8.4, 5.4, C.lime),
    line("M8.6 7.4C8.8 6 9.6 5.2 10.8 4.8", C.brownMid),
    path("M3 16.4H29C29 23.8 23.4 28.8 16 28.8C8.6 28.8 3 23.8 3 16.4Z", H.slate),
    line("M6 19.6H26", C.silver),
  ),
};

writeIcons(ICONS);
