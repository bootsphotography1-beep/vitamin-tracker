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

const ICONS = {
  // Apple: red body with a dip at the top, brown stem, one green leaf, one pale highlight.
  "food-fruit-apple-pear": svg(
    path("M16 10.2C13 7.2 5.6 8.6 5.6 16.6C5.6 23 10 28.6 13.2 28.6C14.8 28.6 15.2 27.8 16 27.8C16.8 27.8 17.2 28.6 18.8 28.6C22 28.6 26.4 23 26.4 16.6C26.4 8.6 19 7.2 16 10.2Z", C.tomato),
    line("M16 10.4C16 8 16.6 6.2 17.6 4.6", C.brownMid),
    path("M18.4 7.6C18.4 4 21.4 2.6 25.6 3C25.6 6.8 22.6 8.8 18.4 7.6Z", C.leafMid),
    line("M9.4 15.2C9.8 13.4 10.8 12.2 12.2 11.6", C.coralL),
  ),

  // Lemon: pointed ends (a nipple at each tip), pale cut face with spokes, yellow rind with a deep gold edge. A leaf at one tip.
  "food-fruit-citrus-lemon": svg(
    group(rot(-24),
      edged("M2.8 16C4.6 15.2 5.6 14.4 6.6 12.4C8.6 8.4 12 7 16 7C20 7 23.4 8.4 25.4 12.4C26.4 14.4 27.4 15.2 29.2 16C27.4 16.8 26.4 17.6 25.4 19.6C23.4 23.6 20 25 16 25C12 25 8.6 23.6 6.6 19.6C5.6 17.6 4.6 16.8 2.8 16Z", H.lemon, H.lemonMid),
      ellipse(16, 16, 9.6, 6.2, H.lemonL),
      line("M7.4 16H24.6M16 16L10.4 11.6M16 16L21.6 11.6M16 16L10.4 20.4M16 16L21.6 20.4", C.gold),
    ),
    path("M24 6.4C24.6 3.6 27.2 2.4 30 3C29.6 6 27.2 7.4 24 6.4Z", C.leafMid),
  ),

  // Strawberry: conical heart, seeds, leafy star cap.
  "food-fruit-berries-red": svg(
    path("M16 29.2C12 27.6 5.4 21.6 5.6 14.4C5.8 10.6 8.6 9 11.6 9.6C13.4 10 14.6 10.6 16 10.6C17.4 10.6 18.6 10 20.4 9.6C23.4 9 26.2 10.6 26.4 14.4C26.6 21.6 20 27.6 16 29.2Z", H.strawberry),
    blob([[11, 15, 0.7], [16, 14.4, 0.7], [21, 15, 0.7], [13.4, 19.4, 0.7], [18.6, 19.4, 0.7], [10.6, 20.6, 0.7], [21.4, 20.6, 0.7], [16, 24, 0.7]], C.cream),
    edged("M5.8 10.6L10.6 9.2L11.8 6.4L14.6 8.6L16 5.6L17.4 8.6L20.2 6.4L21.4 9.2L26.2 10.6L21.2 12.8L16 13.4L10.8 12.8Z", C.leafMid, C.leafMid),
    line("M16 7.6V3.8", C.leafMid),
  ),

  // Grapes: a triangular bunch in two purples, light glints, brown stem and a leaf.
  "food-fruit-grape": svg(
    blob([[16, 12.6, 4.2], [12.4, 18.8, 4.2], [19.6, 18.8, 4.2], [16, 25, 4.2]], H.grapeD),
    blob([[9.4, 12.6, 4], [22.6, 12.6, 4], [8.8, 20.2, 0], [16, 19, 3.8], [16, 12.6, 0]].filter((c) => c[2] > 0), H.grape),
    blob([[10.6, 11.2, 0.9], [23.8, 11.2, 0.9], [17.2, 17.8, 0.9], [14.4, 24, 0.9]], H.grapeL),
    line("M16 8.4C16.2 6.4 16.6 5 17.4 3.6", C.brownMid),
    path("M17.6 6.4C17.4 3.2 20.6 1.8 25.4 2.6C25.8 6.6 22 8.4 17.6 6.4Z", C.leafMid),
  ),

  // Peach: round with a cleft down the front, a blush highlight and a leaf.
  "food-fruit-stone-fruit": svg(
    path("M16 9C8.6 7 4.8 12.4 5.2 18C5.6 24 10.6 28.6 16 28.6C21.4 28.6 26.4 24 26.8 18C27.2 12.4 23.4 7 16 9Z", C.coral),
    line("M16.4 10C14.2 14.6 14.6 21 17.4 27.2", C.coralMid),
    line("M8.8 15.6C9.2 13.8 10.2 12.6 11.8 12", H.peachShade),
    path("M16 8.6C16 4.6 19.4 2.6 24.4 3.2C24.6 7.4 20.8 9.8 16 8.6Z", C.leafMid),
  ),

  // Watermelon wedge: green rind, pale rind band, red flesh, black seeds.
  "food-fruit-melon": svg(
    path("M2.6 7.8H29.4C29.4 18.2 23.6 24.4 16 24.4C8.4 24.4 2.6 18.2 2.6 7.8Z", C.leafMid),
    path("M4.6 9.6H27.4C27.4 18.4 22.6 22.6 16 22.6C9.4 22.6 4.6 18.4 4.6 9.6Z", C.leafL),
    path("M6 9.6H26C26 17.4 21.8 21 16 21C10.2 21 6 17.4 6 9.6Z", H.melon),
    blob([[12, 13.2, 0.9], [20, 13.2, 0.9], [16, 16.8, 0.9], [11.6, 18, 0], [20.4, 18, 0]].filter((c) => c[2] > 0), H.seed),
  ),

  // Pineapple: oval body with a diamond lattice and a spiky crown.
  "food-fruit-pineapple": svg(
    ellipse(16, 19.6, 8.6, 10.4, C.gold),
    line(hatch(16, 19.6, 7.6, 9.4, 1, 1.15, [-12, -8, -4, 0, 4, 8, 12]) + hatch(16, 19.6, 7.6, 9.4, 1, -1.15, [-12, -8, -4, 0, 4, 8, 12]), "#C2531E"),
    edged("M9.6 11.2L10.6 5.6L13.6 8.6L16 2.6L18.4 8.6L21.4 5.6L22.4 11.2Z", C.leafMid, C.leafMid),
  ),

  // Mango: a tilted plump oval with a beak, a red blush on one side and a leaf at the stem.
  "food-fruit-tropical": svg(group(rot(-18, 16, 17),
    path("M2.8 19.4C4 13.6 9 9.4 15.4 8.6C19.6 8.2 22 10 24.6 9.4C28 8.8 30 12.4 29 17.4C28 22.8 23 26.4 16.4 26.2C10 26 5 23.4 2.8 19.4Z", H.mango),
    path("M29 17.4C28 22.8 23 26.4 16.4 26.2C12.4 26.1 9 25 6.4 23C12 23.6 19 22.6 23.2 19.2C25.6 17.2 26.8 14.6 26.4 11.8C28.6 12.8 29.4 14.8 29 17.4Z", H.mangoBlush),
    line("M7.4 16.4C8.6 14 10.6 12.2 13.2 11.2", C.cream),
    path("M24.6 9.4C24.6 5.4 27.6 3.2 30.6 3.6C30.8 7 28 9.6 24.6 9.4Z", C.leafMid),
  )),

  // Kiwi half: hairy brown skin, green flesh, pale core with a ring of black seeds, radial streaks.
  "food-fruit-kiwi": svg(
    group(rot(-22),
      ellipse(16, 16, 12.6, 11.4, C.brownMid),
      ellipse(16, 16, 11, 9.8, H.kiwi),
      line("M16 16L7.6 12.6M16 16L24.4 12.6M16 16L7.6 19.4M16 16L24.4 19.4M16 16V7.8M16 16V24.2", H.kiwiL),
      ellipse(16, 16, 4.6, 3.8, H.kiwiL),
      blob([[16, 12.8, 0.7], [19.2, 14, 0.7], [19.2, 18, 0.7], [16, 19.2, 0.7], [12.8, 18, 0.7], [12.8, 14, 0.7]], H.seed),
    ),
  ),

  // Half coconut: brown husk bowl, white meat rim, hollow centre.
  "food-fruit-coconut": svg(
    path("M3.6 14.4C3.6 22.6 9.2 28.4 16 28.4C22.8 28.4 28.4 22.6 28.4 14.4Z", C.choc),
    ellipse(16, 14.4, 12.8, 6.6, C.cream),
    ellipse(16, 15, 8.8, 3.8, C.tanL),
    line("M7.6 20.4L8.6 23M13 22.8V25.6M19 22.8V25.6M24.4 20.4L23.4 23", C.chocL),
  ),

  // Raisins and dates: a pile of wrinkled dried fruit.
  "food-fruit-dried-fruit": svg(
    path(wobble(10.6, 12.4, 5.6, 4.6, -30, 5, 0.4, 0.07), H.raisinD),
    path(wobble(21.4, 11.6, 5.6, 4.6, 30, 5, 1.4, 0.07), H.raisinD),
    path(wobble(16, 19.6, 6, 5, 8, 5, 2.2, 0.07), H.raisin),
    path(wobble(8.4, 23, 5.4, 4.4, 20, 5, 3.1, 0.07), H.raisin),
    path(wobble(23.6, 23, 5.4, 4.4, -20, 5, 0.9, 0.07), H.raisin),
    line("M7 11.4C8.4 12.2 10 12.2 11.4 11.2M19 11.2C20.4 10.6 22 11 23.4 12M13.6 19.2C15 20.2 17 20.2 18.4 19.2M5.8 23C7 23.8 8.6 23.8 9.8 22.8M21.8 23C23 22.2 24.6 22.4 25.8 23.4", H.raisinL),
  ),

  // Fruit salad: a slate bowl heaped with an apple, an orange and a lime.
  "food-fruit-fruit-mixed": svg(
    circle(10.6, 13, 6.6, C.tomato),
    circle(21.6, 12.6, 6.4, C.orange),
    circle(16, 8.4, 5.4, C.lime),
    path("M2.8 16.4H29.2C29.2 23.8 23.6 29 16 29C8.4 29 2.8 23.8 2.8 16.4Z", H.slate),
    line("M7.6 12C8 10.6 8.8 9.8 10 9.4M17.6 12.6C18.4 11 19.8 10.2 21.2 10.2", C.cream),
    line("M7.8 21C9.6 24.2 12.4 25.8 15 26", C.cream),
  ),
};

writeIcons(ICONS);
